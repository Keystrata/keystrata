"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useStatus } from "./StatusBar";

const ICON: Record<string, string> = {
  chat: "M3 4.5h10v6.5H7l-3 2.5V11H3z",
  code: "M6 5 3 8l3 3M10 5l3 3-3 3",
  image: "M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3M10 6.2h.01",
  video: "M2.5 4h8v8h-8zM10.5 7l3-2v6l-3-2",
  credits:
    "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M8 5v6M6.2 6.5h2.6a1.2 1.2 0 0 1 0 2.4H7.2a1.2 1.2 0 0 0 0 2.4h2.6",
  worker: "M3 3h10v6H3zM5.5 12.5h5M8 9v3.5M5 6h.01M7 6h.01",
  docs: "M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 9h4M6 11h3",
};

const GROUPS = [
  {
    label: "Ask",
    items: [
      ["/app/chat", "Chat", "chat"],
      ["/app/code", "Code", "code"],
    ],
  },
  {
    label: "Make",
    items: [
      ["/app/image", "Image", "image"],
      ["/app/video", "Video", "video"],
    ],
  },
  {
    label: "Account",
    items: [
      ["/app/credits", "Credits", "credits"],
      ["/app/worker", "Worker", "worker"],
    ],
  },
] as const;

function Icon({ name }: { name: string }) {
  return (
    <svg className="app-nav__ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICON[name]} />
    </svg>
  );
}

export function AppNav() {
  const path = usePathname();
  const { data: status } = useStatus();
  // image and video show "Soon" until a worker serves them
  const soon = (icon: string) =>
    (icon === "image" || icon === "video") && !!status && status.models[icon].length === 0;
  return (
    <nav className="app-nav" aria-label="App">
      {/* a plain link: the landing page is static HTML outside the React app */}
      <a className="app-nav__logo" href="/">
        Keystrata
      </a>
      {GROUPS.map((g) => (
        <div key={g.label} className="app-nav__group">
          <span className="app-nav__label">{g.label}</span>
          {g.items.map(([href, label, icon]) => (
            <Link
              key={href}
              href={href}
              className="app-nav__link"
              aria-current={path === href ? "page" : undefined}
            >
              <Icon name={icon} />
              {label}
              {soon(icon) && <span className="soon soon--nav">Soon</span>}
            </Link>
          ))}
        </div>
      ))}
      <div className="app-nav__foot">
        <Link href="/docs" className="app-nav__link">
          <Icon name="docs" />
          Docs
        </Link>
        <p className="app-nav__note">Prompts are never saved.</p>
      </div>
    </nav>
  );
}
