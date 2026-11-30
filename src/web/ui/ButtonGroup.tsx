import type { ReactNode } from "react";
export function ButtonGroup({
  as: Tag = "div",
  align = "start",
  label,
  className,
  children,
}: {
  align?: "start" | "center" | "end";
  className?: string;
  children: ReactNode;
} &
  // Only navigation groups can have a label.
  ({ as: "nav"; label?: string } | { as?: "div"; label?: never })) {
  return (
    <Tag
      className={["pp-actions", `pp-actions--${align}`, className]
        .filter(Boolean)
        .join(" ")}
      aria-label={label}
    >
      {children}
    </Tag>
  );
}
