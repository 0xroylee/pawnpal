import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { ApiError } from "../game/libraryClient.js";
import { t } from "../i18n/t.js";
import { ProfileCard } from "../screens/ProfileScreens.js";
import { CoachSettings } from "./CoachSettings.js";
import { NetworkSettings } from "./NetworkSettings.js";
import { parent } from "./client.js";

type Step =
  | "loading"
  | "create-pin"
  | "unlock"
  | "home"
  | "coach"
  | "data"
  | "network"
  | "change-pin";

function PinForm({
  create,
  changing,
  retryAfterMs,
  onSubmit,
  onBack,
}: {
  create: boolean;
  changing?: boolean;
  retryAfterMs: number;
  onSubmit: (pin: string, confirmation: string) => Promise<void>;
  onBack: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"mismatch" | "wrong" | "generic">();
  const [lockedUntil, setLockedUntil] = useState(
    () => Date.now() + retryAfterMs,
  );
  const [now, setNow] = useState(Date.now);
  const seconds = Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  useEffect(() => {
    if (seconds === 0) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [now, seconds]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const pin = String(data.get("pin") ?? "");
    const confirm = String(data.get("confirm") ?? "");
    setError(undefined);
    if (create && pin !== confirm) {
      setError("mismatch");
      return;
    }
    setBusy(true);
    try {
      await onSubmit(pin, confirm);
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        const now = Date.now();
        setNow(now);
        setLockedUntil(now + 60_000);
      } else {
        setError(
          error instanceof ApiError && error.status === 401
            ? "wrong"
            : "generic",
        );
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <ProfileCard>
      <h1>
        {t(
          changing
            ? "parent.changePin"
            : create
              ? "parent.createPin"
              : "parent.unlock",
        )}
      </h1>
      <form
        className="pp-library__form"
        onSubmit={(event) => void submit(event)}
      >
        <label>
          {t("parent.pin")}
          <input
            name="pin"
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            required
            autoComplete={create ? "new-password" : "current-password"}
          />
        </label>
        {create && (
          <label>
            {t("parent.pinConfirm")}
            <input
              name="confirm"
              type="password"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              required
              autoComplete="new-password"
            />
          </label>
        )}
        {seconds > 0 && <p role="status">{t("parent.locked", { seconds })}</p>}
        {error && (
          <p role="alert">
            {t(
              error === "generic"
                ? "library.error"
                : error === "wrong"
                  ? "parent.pinWrong"
                  : "parent.pinMismatch",
            )}
          </p>
        )}
        <div className="pp-library__actions">
          <button
            className="pp-btn pp-btn--primary"
            type="submit"
            disabled={busy || seconds > 0}
          >
            {t(create ? "parent.savePin" : "parent.unlockButton")}
          </button>
          <button
            className="pp-btn pp-btn--ghost"
            type="button"
            disabled={busy}
            onClick={onBack}
          >
            {t("library.back")}
          </button>
        </div>
      </form>
    </ProfileCard>
  );
}

export function ParentScreen({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<Step>("loading");
  const [retryAfter, setRetryAfter] = useState(0);
  const [dataFolder, setDataFolder] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  useEffect(() => {
    let active = true;
    void parent
      .status()
      .then((status) => {
        if (!active) return;
        setRetryAfter(status.retryAfterMs);
        setStep(
          status.unlocked ? "home" : status.pinSet ? "unlock" : "create-pin",
        );
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await work();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setStep("unlock");
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const goHome = () => {
    setFailed(false);
    setConfirm("");
    setStep("home");
  };
  if (step === "create-pin" || step === "unlock" || step === "change-pin")
    return (
      <PinForm
        key={step}
        create={step !== "unlock"}
        changing={step === "change-pin"}
        retryAfterMs={step === "unlock" ? retryAfter : 0}
        onBack={step === "change-pin" ? goHome : onDone}
        onSubmit={async (pin, confirm) => {
          if (step === "unlock") await parent.unlock(pin);
          else await parent.pin(pin, confirm);
          setStep("home");
        }}
      />
    );
  if (step === "coach")
    return (
      <ProfileCard>
        <CoachSettings onDone={goHome} />
        {failed && <p role="alert">{t("library.error")}</p>}
        <button className="pp-btn pp-btn--ghost" type="button" onClick={goHome}>
          {t("library.back")}
        </button>
      </ProfileCard>
    );
  if (step === "network")
    return (
      <ProfileCard>
        <NetworkSettings />
        <button className="pp-btn pp-btn--ghost" type="button" onClick={goHome}>
          {t("library.back")}
        </button>
      </ProfileCard>
    );
  if (step === "data")
    return (
      <ProfileCard>
        <h1>{t("parent.data")}</h1>
        <p>{t("parent.dataFolder")}</p>
        <code className="pp-parent__path">{dataFolder}</code>
        <form
          className="pp-library__form"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirm === "RESET")
              void run(async () => {
                await parent.reset(confirm);
                onDone();
              });
          }}
        >
          <label>
            {t("parent.confirmReset")}
            <input
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="off"
            />
          </label>
          <button
            className="pp-btn pp-btn--secondary"
            type="submit"
            disabled={busy || confirm !== "RESET"}
          >
            {t("parent.reset")}
          </button>
        </form>
        {failed && <p role="alert">{t("library.error")}</p>}
        <button className="pp-btn pp-btn--ghost" type="button" onClick={goHome}>
          {t("library.back")}
        </button>
      </ProfileCard>
    );
  return (
    <ProfileCard>
      <h1>{t("parent.title")}</h1>
      {step === "loading" ? (
        <p role={failed ? "alert" : "status"}>
          {t(failed ? "library.error" : "parent.loading")}
        </p>
      ) : (
        <div className="pp-parent__menu">
          <button
            className="pp-btn pp-btn--secondary"
            disabled={busy}
            type="button"
            onClick={() => setStep("network")}
          >
            {t("network.title")}
          </button>
          <button
            className="pp-btn pp-btn--secondary"
            disabled={busy}
            type="button"
            onClick={() => setStep("coach")}
          >
            {t("parent.coach")}
          </button>
          <button
            className="pp-btn pp-btn--secondary"
            disabled={busy}
            type="button"
            onClick={() =>
              void run(async () => {
                const { dataFolder } = await parent.data();
                setDataFolder(dataFolder);
                setStep("data");
              })
            }
          >
            {t("parent.data")}
          </button>
          <button
            className="pp-btn pp-btn--secondary"
            disabled={busy}
            type="button"
            onClick={() => setStep("change-pin")}
          >
            {t("parent.changePin")}
          </button>
          {failed && <p role="alert">{t("library.error")}</p>}
        </div>
      )}
      <button className="pp-btn pp-btn--ghost" type="button" onClick={onDone}>
        {t("review.done")}
      </button>
    </ProfileCard>
  );
}
