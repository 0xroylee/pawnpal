import { Button, ButtonGroup, IconButton } from "../ui/index.js";
import { Volume2, VolumeX } from "lucide-react";
import type { CoachMessage } from "../coach/coachState.js";
import { t } from "../i18n/t.js";
import { GradeChip } from "./GradeChip.js";
import { Pip } from "./Pip.js";

export function CoachFeedback({
  message,
  onDismiss,
  retryActions,
  speech,
}: {
  message?: CoachMessage;
  onDismiss?: () => void;
  speech?: { enabled: boolean; onToggle: () => void };
  retryActions?: {
    tryAgain: () => void;
    showMe: () => void;
    keepMove: () => void;
  };
}) {
  if (!message) return null;
  const isHint = message.mode.startsWith("hint");
  const isThinking = message.pip === "thinking";
  return (
    <div
      className={`pp-feedback${message.grade ? ` pp-feedback--${message.grade}` : ""}`}
      data-mode={message.mode}
    >
      <Pip mood={message.pip} className="pp-feedback__pip" />
      <div className="pp-feedback__body">
        <div className="pp-feedback__label">
          {message.grade && <GradeChip grade={message.grade} />}
          {speech && (
            <IconButton
              className="pp-feedback__voice"
              onPress={speech.onToggle}
              label={t(
                speech.enabled ? "rewards.voiceMute" : "rewards.voiceOn",
              )}
            >
              {speech.enabled ? (
                <Volume2 aria-hidden="true" />
              ) : (
                <VolumeX aria-hidden="true" />
              )}
            </IconButton>
          )}
        </div>
        <p
          className="pp-feedback__text"
          data-testid="coach-text"
          data-fact-kind={message.kind}
          data-mode={message.mode}
          data-source={message.source ?? (isThinking ? undefined : "template")}
          data-reason={message.reason}
        >
          {isThinking ? (
            <span className="pp-typing" aria-label={t("coach.thinking")}>
              <i />
              <i />
              <i />
            </span>
          ) : (
            message.text
          )}
        </p>
      </div>
      {message.mode === "nudge" && retryActions ? (
        <ButtonGroup align="end" className="pp-feedback__actions">
          <Button kind="plain" onPress={retryActions.keepMove}>
            {t("coach.keepMove")}
          </Button>
          <Button kind="secondary" onPress={retryActions.showMe}>
            {t("coach.showMe")}
          </Button>
          <Button kind="primary" onPress={retryActions.tryAgain}>
            {t("coach.tryAgain")}
          </Button>
        </ButtonGroup>
      ) : (
        !isHint &&
        message.mode !== "praise" &&
        onDismiss && (
          <ButtonGroup align="end" className="pp-feedback__actions">
            <Button kind="primary" onPress={onDismiss}>
              {t("coach.ok")}
            </Button>
          </ButtonGroup>
        )
      )}
    </div>
  );
}
