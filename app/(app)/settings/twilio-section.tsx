import type { User } from "@prisma/client";
import { DEFAULT_DISCLOSURE } from "@/lib/twilio/routing";
import { updateTwilioSettings } from "@/lib/twilio/actions";

export function TwilioSection({
  user,
  appUrl,
}: {
  user: User;
  appUrl: string;
}) {
  return (
    <form
      action={updateTwilioSettings}
      className="mt-6 rounded-xl border border-[var(--color-line)] bg-white p-5"
    >
      <h2 className="font-medium">Phone calls</h2>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        Point a Twilio number at this app and its calls become tasks
        automatically.
      </p>

      <div className="mt-4">
        <label
          htmlFor="twilioPhoneNumber"
          className="block text-sm font-medium"
        >
          Your Twilio number
        </label>
        <input
          id="twilioPhoneNumber"
          name="twilioPhoneNumber"
          type="tel"
          defaultValue={user.twilioPhoneNumber ?? ""}
          placeholder="+15551234567"
          className="mt-2 w-full rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
        />
        <p className="mt-1.5 text-xs text-[var(--color-muted)]">
          E.164 form. Inbound calls are routed to an account by the number
          dialed, so each number belongs to exactly one account.
        </p>
      </div>

      <div className="mt-4">
        <label
          htmlFor="recordingDisclosure"
          className="block text-sm font-medium"
        >
          Recording disclosure
        </label>
        <textarea
          id="recordingDisclosure"
          name="recordingDisclosure"
          rows={2}
          defaultValue={user.recordingDisclosure ?? ""}
          placeholder={DEFAULT_DISCLOSURE}
          className="mt-2 w-full rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
        />
        <p className="mt-1.5 text-xs text-[var(--color-muted)]">
          Spoken before recording starts, on inbound and outbound calls alike.
          Many jurisdictions require all-party consent, and this is the only way
          the other side learns a recording is running — so it cannot be turned
          off, only reworded.
        </p>
      </div>

      <div className="mt-5 rounded-lg bg-[var(--color-canvas)] p-4 text-xs">
        <p className="font-medium">
          In the Twilio console, set on your number:
        </p>
        <ul className="mt-2 space-y-1 text-[var(--color-muted)]">
          <li>
            A call comes in →{" "}
            <code className="text-[var(--color-ink)]">
              {appUrl}/api/twilio/voice
            </code>{" "}
            (HTTP POST)
          </li>
          <li>
            Call status changes →{" "}
            <code className="text-[var(--color-ink)]">
              {appUrl}/api/twilio/status
            </code>{" "}
            (HTTP POST)
          </li>
        </ul>
        <p className="mt-2 text-[var(--color-muted)]">
          Requests are rejected unless they carry a valid Twilio signature, and
          the signature is checked against APP_URL — so that env var has to
          match these URLs exactly.
        </p>
      </div>

      <button
        type="submit"
        className="mt-6 rounded-lg bg-[var(--color-ink)] px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
      >
        Save
      </button>
    </form>
  );
}
