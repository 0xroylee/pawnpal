import type { ReactNode } from "react";
import type { Spacing } from "./spacing.js";
export function Card({
  as: Tag = "div",
  padding,
  labelledBy,
  className,
  children,
}: {
  padding?: Spacing;
  className?: string;
  children: ReactNode;
} &
  // Only sections can be labelled.
  (
    { as: "section"; labelledBy?: string } | { as?: "div"; labelledBy?: never }
  )) {
  return (
    <Tag
      className={["pp-card", padding && `pp-card--pad-${padding}`, className]
        .filter(Boolean)
        .join(" ")}
      aria-labelledby={labelledBy}
    >
      {children}
    </Tag>
  );
}
