import type { ReactNode } from "react";
type Props = {
  kind?: "primary" | "secondary" | "plain";
  appearance?: "critical" | "reward";
  size?: "regular" | "compact" | "hero";
  accessibilityLabel?: string;
  describedBy?: string;
  className?: string;
  children: ReactNode;
} & (
  | {
      to: string;
      onPress?: never;
      disabled?: never;
      pressed?: never;
      submit?: never;
    }
  | {
      to?: never;
      onPress?: () => void;
      disabled?: boolean;
      pressed?: boolean;
      submit?: boolean;
    }
);
// An anchor is rendered only when to is nonempty.
export function Button({
  kind = "primary",
  appearance,
  size = "regular",
  disabled,
  pressed,
  accessibilityLabel,
  describedBy,
  submit,
  to,
  onPress,
  className,
  children,
}: Props) {
  const variant =
    size === "hero"
      ? "primary"
      : (appearance ?? (kind === "plain" ? "ghost" : kind));
  const classes = [
    "pp-btn",
    `pp-btn--${variant}`,
    size === "compact" && "pp-btn--sm",
    size === "hero" && "pp-btn--hero",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  if (to)
    return (
      <a
        className={classes}
        href={to}
        aria-label={accessibilityLabel}
        aria-describedby={describedBy}
      >
        {children}
      </a>
    );
  return (
    <button
      className={classes}
      type={submit ? "submit" : "button"}
      disabled={disabled}
      aria-pressed={pressed}
      aria-label={accessibilityLabel}
      aria-describedby={describedBy}
      onClick={onPress}
    >
      {children}
    </button>
  );
}
