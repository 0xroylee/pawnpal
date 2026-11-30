import type { ReactNode } from "react";
import type { Difficulty } from "../../shared/game/difficulty.js";
export function Tile({
  variant = "choice",
  selected,
  disabled,
  accessibilityLabel,
  level,
  onPress,
  className,
  children,
}: {
  variant?: "choice" | "level" | "profile";
  selected?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  level?: Difficulty;
  onPress: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={[variant === "choice" ? "pp-tile" : `pp-${variant}`, className]
        .filter(Boolean)
        .join(" ")}
      aria-pressed={selected}
      aria-label={accessibilityLabel}
      data-level={level}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  );
}
