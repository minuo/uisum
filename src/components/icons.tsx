import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Base({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Base>
  );
}

export function IconDownload(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 3v12" />
      <path d="m7 11 5 5 5-5" />
      <path d="M4 19h16" />
    </Base>
  );
}

export function IconCompass(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.5 8.5-2 5-5 2 2-5z" />
    </Base>
  );
}

export function IconGrid(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </Base>
  );
}

export function IconCube(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 3 4 7.2v9.6L12 21l8-4.2V7.2z" />
      <path d="M4 7.2 12 11.5l8-4.3" />
      <path d="M12 11.5V21" />
    </Base>
  );
}

export function IconFile(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </Base>
  );
}

export function IconMenu(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Base>
  );
}

export function IconClose(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </Base>
  );
}

export function IconSidebarCollapse(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
      <path d="m15.5 9.5-2.5 2.5 2.5 2.5" />
    </Base>
  );
}

export function IconSidebarExpand(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
      <path d="m13.5 9.5 2.5 2.5-2.5 2.5" />
    </Base>
  );
}

export function IconChevronRight(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m9 6 6 6-6 6" />
    </Base>
  );
}

export function IconShield(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 3 5 6v5.5c0 4.4 3 7.6 7 9.5 4-1.9 7-5.1 7-9.5V6z" />
      <path d="m9 12 2 2 4-4" />
    </Base>
  );
}

export function IconEye(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </Base>
  );
}

// 分类小图标：按 slug 特征匹配简洁几何符号，风格统一
export function CategoryIcon({ slug, className = "h-4 w-4" }: { slug: string; className?: string }) {
  const leaf = slug.split("/").pop() ?? "";
  switch (leaf) {
    case "bearings":
      return (
        <Base className={className}>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="3.5" />
          <circle cx="12" cy="6.5" r="0.6" fill="currentColor" />
          <circle cx="17.5" cy="12" r="0.6" fill="currentColor" />
          <circle cx="12" cy="17.5" r="0.6" fill="currentColor" />
          <circle cx="6.5" cy="12" r="0.6" fill="currentColor" />
        </Base>
      );
    case "flanges":
      return (
        <Base className={className}>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4" />
          <path d="M12 5.5v1M18.5 12h-1M12 18.5v-1M5.5 12h1" />
        </Base>
      );
    case "fasteners":
      return (
        <Base className={className}>
          <path d="M8 4h8l3 4.5L16 13H8l-3-4.5z" transform="translate(0 -1)" />
          <path d="M10 13v7M14 13v7M10 16h4M10 19h4" />
        </Base>
      );
    case "fittings":
      return (
        <Base className={className}>
          <path d="M4 9h5a5 5 0 0 1 5 5v6" />
          <path d="M4 13h4.5a1.5 1.5 0 0 1 1.5 1.5V20" />
          <path d="M2.5 9v4M14 20h-5" />
        </Base>
      );
    case "seals":
      return (
        <Base className={className}>
          <ellipse cx="12" cy="12" rx="9" ry="6" />
          <ellipse cx="12" cy="12" rx="4.5" ry="2.6" />
        </Base>
      );
    case "valves":
      return (
        <Base className={className}>
          <path d="m4 9 7 3-7 3zM20 9l-7 3 7 3z" />
          <path d="M11 12h2V7h-2zM8 5h8" />
        </Base>
      );
    case "gears":
      return (
        <Base className={className}>
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8" />
        </Base>
      );
    case "springs":
      return (
        <Base className={className}>
          <path d="M6 4h12M6 4c11 0 11 3.2 0 3.2S-5 10.4 18 10.4s11 3.2 0 3.2" />
          <path d="M6 10.4c11 0 11 3.2 0 3.2S-5 16.8 18 16.8" />
          <path d="M6 20h12" />
        </Base>
      );
    default:
      return <IconCube className={className} />;
  }
}
