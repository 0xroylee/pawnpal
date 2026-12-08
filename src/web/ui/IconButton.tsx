import type { ReactNode } from "react";
export function IconButton({
  label,
  onPress,
  disabled,
  pressed,
  className,
  children,
}: {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={["pp-iconbtn", className].filter(Boolean).join(" ")}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onPress}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
