import type { Call, Task } from "@prisma/client";

export interface DigestCall {
  call: Pick<Call, "id" | "title" | "summary" | "occurredAt" | "durationSec">;
  tasks: Pick<Task, "title" | "notes" | "dueAt" | "dueHasTime" | "priority">[];
}

export interface RenderedDigest {
  subject: string;
  text: string;
  html: string;
  /** Slack Block Kit blocks. Falls back to `text` in notifications. */
  blocks: unknown[];
}

function formatDue(
  dueAt: Date | null,
  dueHasTime: boolean,
  timeZone: string,
): string | null {
  if (!dueAt) return null;
  return dueAt.toLocaleString("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    ...(dueHasTime ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}

function callHeading(call: DigestCall["call"], timeZone: string): string {
  const when = call.occurredAt.toLocaleString("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${call.title ?? "Untitled call"} · ${when}`;
}

export function renderDigest(
  items: DigestCall[],
  opts: { appUrl: string; timeZone?: string },
): RenderedDigest {
  const timeZone = opts.timeZone ?? "UTC";
  const taskCount = items.reduce((n, i) => n + i.tasks.length, 0);

  const subject =
    items.length === 1
      ? `${taskCount} task${taskCount === 1 ? "" : "s"} from ${items[0]!.call.title ?? "your call"}`
      : `${taskCount} task${taskCount === 1 ? "" : "s"} from ${items.length} calls`;

  // ---- plain text -------------------------------------------------------
  const textParts: string[] = [];
  for (const item of items) {
    textParts.push(callHeading(item.call, timeZone));
    if (item.call.summary) textParts.push(item.call.summary);
    textParts.push("");

    if (item.tasks.length === 0) {
      textParts.push("  No commitments found.");
    } else {
      for (const task of item.tasks) {
        const due = formatDue(task.dueAt, task.dueHasTime, timeZone);
        textParts.push(`  • ${task.title}${due ? ` — due ${due}` : ""}`);
        if (task.notes) textParts.push(`    ${task.notes}`);
      }
    }
    textParts.push("");
    textParts.push(`  ${opts.appUrl}/calls/${item.call.id}`);
    textParts.push("");
  }
  const text = textParts.join("\n").trim();

  // ---- html -------------------------------------------------------------
  const htmlParts: string[] = [
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;color:#1c1a17">`,
  ];
  for (const item of items) {
    htmlParts.push(
      `<h2 style="font-size:17px;margin:24px 0 4px">${escapeHtml(
        item.call.title ?? "Untitled call",
      )}</h2>`,
      `<p style="color:#6b6560;font-size:13px;margin:0 0 12px">${escapeHtml(
        callHeading(item.call, timeZone).split(" · ")[1] ?? "",
      )}</p>`,
    );
    if (item.call.summary) {
      htmlParts.push(
        `<p style="line-height:1.6;margin:0 0 16px">${escapeHtml(item.call.summary)}</p>`,
      );
    }
    if (item.tasks.length === 0) {
      htmlParts.push(
        `<p style="color:#6b6560;margin:0 0 16px">No commitments found.</p>`,
      );
    } else {
      htmlParts.push(`<ul style="padding-left:18px;margin:0 0 16px">`);
      for (const task of item.tasks) {
        const due = formatDue(task.dueAt, task.dueHasTime, timeZone);
        htmlParts.push(
          `<li style="margin-bottom:10px;line-height:1.5"><strong>${escapeHtml(
            task.title,
          )}</strong>${due ? ` <span style="color:#b4552d">— due ${escapeHtml(due)}</span>` : ""}${
            task.notes
              ? `<br><span style="color:#6b6560;font-size:14px">${escapeHtml(task.notes)}</span>`
              : ""
          }</li>`,
        );
      }
      htmlParts.push(`</ul>`);
    }
    htmlParts.push(
      `<p style="margin:0 0 24px"><a href="${opts.appUrl}/calls/${item.call.id}" style="color:#b4552d">Review this call</a></p>`,
    );
  }
  htmlParts.push(`</div>`);

  // ---- slack ------------------------------------------------------------
  const blocks: unknown[] = [];
  for (const item of items) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*<${opts.appUrl}/calls/${item.call.id}|${escapeSlack(
          item.call.title ?? "Untitled call",
        )}>*\n${escapeSlack(item.call.summary ?? "")}`,
      },
    });
    if (item.tasks.length > 0) {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: item.tasks
            .map((task) => {
              const due = formatDue(task.dueAt, task.dueHasTime, timeZone);
              return `• ${escapeSlack(task.title)}${due ? ` _(due ${due})_` : ""}`;
            })
            .join("\n"),
        },
      });
    }
    blocks.push({ type: "divider" });
  }

  return { subject, text, html: htmlParts.join(""), blocks };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Slack treats these three as markup control characters. */
function escapeSlack(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
