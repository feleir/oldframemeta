"use client";

import CopyButton from "@/components/CopyButton";

/**
 * "Copy summary" (home, archetype and card heroes): puts a ready-to-paste text (Discord, Reddit, a group chat)
 * on the clipboard. A CopyButton with the summary's label and tooltip.
 *
 *   <CopySummary text={summaryText} />
 */
export default function CopySummary({ text, label = "Copy summary", copied }: { text: string; label?: string; copied?: string }) {
  return <CopyButton text={text} label={label} copied={copied} title="Copy a short text summary with a link, for Discord or Reddit" />;
}
