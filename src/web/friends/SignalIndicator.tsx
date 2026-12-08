import { t } from "../i18n/t.js";
import { IconButton } from "../ui/IconButton.js";
import type { FriendSignal } from "./signal.js";

export function SignalIndicator({
  signal,
  animal,
  open,
  onToggle,
}: {
  signal: FriendSignal;
  animal: string;
  open: boolean;
  onToggle: () => void;
}) {
  const label =
    signal.level === "reconnecting"
      ? t("friends.reconnecting")
      : signal.rttMs === undefined
        ? t("friends.signal.measuring")
        : t("friends.signal.delay", { ms: signal.rttMs });
  return (
    <span className="pp-signal" data-signal={signal.level}>
      <IconButton
        className="pp-signal__button"
        label={t(`friends.signal.${signal.level}`, { animal })}
        pressed={open}
        onPress={onToggle}
      >
        <span className="pp-signal__bars" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </IconButton>
      {open && <span className="pp-signal__label">{label}</span>}
    </span>
  );
}
