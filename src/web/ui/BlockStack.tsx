import type { ReactNode } from "react";
import type { Spacing } from "./spacing.js";
export function BlockStack({
  as: Tag = "div",
  spacing = "base",
  inlineAlignment = "stretch",
  padding,
  className,
  children,
}: {
  as?: "div" | "section" | "nav";
  spacing?: Spacing;
  inlineAlignment?: "start" | "center" | "end" | "stretch";
  padding?: Spacing;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag
      className={[
        "pp-stack",
        "pp-stack--block",
        `pp-stack--gap-${spacing}`,
        `pp-stack--inline-${inlineAlignment}`,
        padding && `pp-stack--pad-${padding}`,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </Tag>
  );
}
