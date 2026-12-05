# Builds Keystrata from a committed revision and ships it to the VPS as a new release.
#   .\infra\vps\deploy.ps1                      # deploy HEAD
#   .\infra\vps\deploy.ps1 -Ref v0.2.0          # deploy a tag or commit
# The build runs from `git archive`, so local .env files and uncommitted changes never reach production.
# NEXT_PUBLIC_* values are baked into the web bundle: after the mainnet contract deploy, fill them in
# infra/vps/web.build.env (from packages/contracts/deployments/4663.json) and deploy again.
param(
  [string]$Ref = "HEAD",
  [string]$HostName = "202.155.16.206",
  [string]$Key = "$env:USERPROFILE\.ssh\id_ed25519_keystrata"
)
$ErrorActionPreference = "Stop"
$repo = (git rev-parse --show-toplevel).Trim()
$sha = (git -C $repo rev-parse --short $Ref).Trim()
$work = Join-Path $env:LOCALAPPDATA "mb\$sha"   # short path: node_modules nests deep
function Remove-Tree($p) { if (Test-Path $p) { cmd /c rd /s /q "\\?\$p" } }
$ssh = @("-i", $Key, "-o", "BatchMode=yes")

Write-Host "==> building $sha in $work"
Remove-Tree $work
New-Item -ItemType Directory $work | Out-Null
git -C $repo archive --format=tar --output "$work.tar" $Ref
tar -xf "$work.tar" -C $work
Remove-Item "$work.tar"

Push-Location $work
try {
  # build-time public config for the web bundle (mainnet; addresses empty until the contracts are deployed)
  Get-Content (Join-Path $repo "infra/vps/web.build.env") | Where-Object { $_ -match '^\s*NEXT_PUBLIC_\w+=' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    Set-Item "env:$($k.Trim())" $v.Trim()
  }
  # flat node_modules: Windows cannot create the symlinks Next's standalone tracer copies from pnpm's store
  Add-Content .npmrc "node-linker=hoisted"
  pnpm install --frozen-lockfile
  if ($LASTEXITCODE) { throw "pnpm install failed" }
  pnpm turbo run build --filter=@wi/web... --filter=@wi/coordinator... --filter=@wi/worker...
  if ($LASTEXITCODE) { throw "build failed" }

  # assemble the release: web = Next standalone + static + public, coordinator = pnpm deploy (prod deps only)
  $out = Join-Path $work "release"
  New-Item -ItemType Directory "$out/web" | Out-Null
  Copy-Item -Recurse "apps/web/.next/standalone/*" "$out/web"
  Copy-Item -Recurse "apps/web/.next/static" "$out/web/apps/web/.next/static"
  Copy-Item -Recurse "apps/web/public" "$out/web/apps/web/public"
  pnpm --filter @wi/coordinator deploy --prod "$out/coordinator"
  if ($LASTEXITCODE) { throw "coordinator bundle failed" }
  pnpm --filter @wi/worker deploy --prod "$out/worker"
  if ($LASTEXITCODE) { throw "worker bundle failed" }
  tar -czf "$work/miro-$sha.tgz" -C $out web coordinator worker
} finally { Pop-Location }

Write-Host "==> uploading"
scp @ssh "$work/miro-$sha.tgz" "root@${HostName}:/tmp/miro-$sha.tgz"
if ($LASTEXITCODE) { throw "upload failed" }

Write-Host "==> activating release $sha"
$remote = @"
set -euo pipefail
dir=/opt/miro/releases/$sha
rm -rf `$dir && mkdir -p `$dir
tar -xzf /tmp/miro-$sha.tgz -C `$dir && rm /tmp/miro-$sha.tgz
chown -R miro:miro `$dir
ln -sfn `$dir /opt/miro/current
systemctl restart miro-web
if systemctl is-enabled --quiet miro-coordinator 2>/dev/null; then systemctl restart miro-coordinator; fi
if systemctl is-enabled --quiet miro-worker 2>/dev/null; then systemctl restart miro-worker; fi
ls -1dt /opt/miro/releases/* | tail -n +4 | xargs -r rm -rf
sleep 3
curl -fsS -o /dev/null -w 'web %{http_code}\n' http://127.0.0.1:3400/
"@
# ship the script as a file: Windows PowerShell prefixes piped stdin with a BOM, which bash cannot parse
$script = Join-Path $work "activate.sh"
[IO.File]::WriteAllText($script, ($remote -replace "`r", ""), (New-Object Text.UTF8Encoding $false))
scp @ssh $script "root@${HostName}:/tmp/miro-activate-$sha.sh"
ssh @ssh "root@$HostName" "bash /tmp/miro-activate-$sha.sh; rc=`$?; rm -f /tmp/miro-activate-$sha.sh; exit `$rc"
if ($LASTEXITCODE) { throw "activation failed" }
Remove-Tree $work
Write-Host "==> deployed $sha"
