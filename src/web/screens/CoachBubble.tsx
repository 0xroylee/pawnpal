import { Button, ButtonGroup, IconButton } from "../ui/index.js";
import { Volume2, VolumeX } from "lucide-react";
import type { CoachMessage } from "../coach/coachState.js";
import { t } from "../i18n/t.js";
import { Pip } from "./Pip.js";

import { GradeChip } from "./GradeChip.js";

export function CoachBubble({
  message,
  onDismiss,
  retryActions,
  speech,
  reserveSpeech = false,
}: {
  message?: CoachMessage;
  onDismiss?: () => void;
  speech?: { enabled: boolean; onToggle: () => void };
  reserveSpeech?: boolean;
  retryActions?: {
    tryAgain: () => void;
    showMe: () => void;
    keepMove: () => void;
  };
}) {
  if (!message) return null;

  const isHint = message.mode.startsWith("hint");
  const compact = isHint || message.mode === "praise";
  const isThinking = message.pip === "thinking";
  return (
    <div className="pp-coach">
      <Pip mood={message.pip} />
      <div
        className={`pp-bubble${compact ? " pp-bubble--compact" : ""}${reserveSpeech ? " pp-bubble--voice" : ""}`}
      >
        {speech && (
          <IconButton
            className="pp-bubble__voice"
            onPress={speech.onToggle}
            label={t(speech.enabled ? "rewards.voiceMute" : "rewards.voiceOn")}
          >
            {speech.enabled ? (
              <Volume2 aria-hidden="true" />
            ) : (
              <VolumeX aria-hidden="true" />
            )}
          </IconButton>
        )}
        {message.grade && (
          <div className="pp-bubble__label">
            <GradeChip grade={message.grade} />
          </div>
        )}
        <p
          className="pp-bubble__text"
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
        {message.mode === "nudge" && retryActions ? (
          <ButtonGroup className="pp-bubble__actions">
            <Button kind="primary" onPress={retryActions.tryAgain}>
              {t("coach.tryAgain")}
            </Button>
            <Button kind="secondary" onPress={retryActions.showMe}>
              {t("coach.showMe")}
            </Button>
            <Button kind="plain" onPress={retryActions.keepMove}>
              {t("coach.keepMove")}
            </Button>
          </ButtonGroup>
        ) : (
          !isHint &&
          onDismiss &&
          message.mode !== "praise" && (
            <ButtonGroup className="pp-bubble__actions">
              <Button kind="primary" onPress={onDismiss}>
                {t("coach.ok")}
              </Button>
            </ButtonGroup>
          )
        )}
      </div>
    </div>
  );
}
