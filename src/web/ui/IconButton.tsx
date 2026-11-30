import type { ReactNode } from "react";
export function IconButton({
  label,
  onPress,
  disabled,
  className,
  children,
}: {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={["pp-iconbtn", className].filter(Boolean).join(" ")}
      aria-label={label}
      onClick={onPress}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
