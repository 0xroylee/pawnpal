import type { ReactNode } from "react";
import type { Spacing } from "./spacing.js";
export function InlineStack({
  as: Tag = "div",
  spacing = "base",
  blockAlignment = "center",
  inlineAlignment = "start",
  wrap = true,
  className,
  children,
}: {
  as?: "div" | "section" | "nav";
  spacing?: Spacing;
  blockAlignment?: "start" | "center" | "end" | "baseline";
  inlineAlignment?: "start" | "center" | "end";
  wrap?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag
      className={[
        "pp-stack",
        "pp-stack--inline",
        `pp-stack--gap-${spacing}`,
        `pp-stack--block-${blockAlignment}`,
        `pp-stack--justify-${inlineAlignment}`,
        !wrap && "pp-stack--nowrap",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </Tag>
  );
}
