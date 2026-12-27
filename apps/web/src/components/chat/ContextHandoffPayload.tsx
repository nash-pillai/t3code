import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2HandoffDetail,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";

import { useTurnItemDetail } from "../../state/queries";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { MessageCopyButton } from "./MessageCopyButton";

export function ContextHandoffPayloadQuery({
  environmentId,
  item,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: Extract<OrchestrationV2TurnItem, { type: "handoff" }>;
}) {
  const { contextHandoff } = useV2ItemSupport({
    environmentId,
    sourceThreadId: item.threadId,
    sourceItemId: item.id,
  });
  const result = useTurnItemDetail({
    environmentId,
    threadId: item.threadId,
    itemId: item.id,
    revision:
      contextHandoff === null || contextHandoff.delivery?.status === "pending"
        ? "live"
        : `handoff:${DateTime.formatIso(contextHandoff.updatedAt)}`,
  });
  if (result.isPending)
    return (
      <p className="py-2 text-xs text-muted-foreground">
        <T>Loading handoff details…</T>
      </p>
    );
  return <ContextHandoffPayload detail={result.data?.handoff} />;
}

export function ContextHandoffPayload({
  detail,
}: {
  readonly detail?: OrchestrationV2HandoffDetail | undefined;
}) {
  const gt = useGT();
  const payload = detail?.payload;
  const sent = detail?.status === "injected" || detail?.status === "inline";
  const label =
    detail?.status === "injected"
      ? gt`Injected into provider history`
      : detail?.status === "inline"
        ? gt`Sent with the user prompt`
        : detail?.status === "unconfirmed"
          ? gt`Delivery unconfirmed`
          : detail?.status === "failed"
            ? gt`Handoff failed`
            : detail?.status === "superseded"
              ? gt`Handoff superseded`
              : detail?.status === "undelivered"
                ? gt`Handoff not delivered`
                : gt`Handoff details unavailable`;
  const copyText =
    payload?.mode === "injected"
      ? JSON.stringify(
          payload.items.map(({ role, text }) => ({
            type: "message",
            role,
            content: [{ type: role === "user" ? "input_text" : "output_text", text }],
          })),
          null,
          2,
        )
      : payload?.userPrompt === undefined
        ? payload?.context
        : `${payload.context}\n\nUser message:\n${payload.userPrompt}`;
  return (
    <div className="mb-2 min-w-0 rounded-md border border-border/70 bg-muted/20">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{label}</span>
        {payload ? (
          <span>{gt`Included: ${{ included: payload.includedItems }} · Omitted: ${{ omitted: payload.omittedItems }}`}</span>
        ) : null}
        {copyText !== undefined ? (
          <MessageCopyButton
            label={
              detail?.fidelity === "reconstructed"
                ? gt`Copy reconstruction`
                : gt`Copy handoff payload`
            }
            text={copyText}
            variant="ghost"
            className="ms-auto"
          />
        ) : null}
      </div>
      {detail?.fidelity === "reconstructed" ? (
        <p className="px-3 pb-2 text-xs text-muted-foreground">
          <T>Reconstructed from the saved selection. The original payload was not recorded.</T>
        </p>
      ) : sent && payload === undefined ? (
        <p className="px-3 pb-2 text-xs text-muted-foreground">
          <T>Only delivery metadata is available for this handoff.</T>
        </p>
      ) : null}
      {payload ? (
        <div className="max-h-96 overflow-auto border-t border-border/70 p-3">
          {payload.mode === "injected" ? (
            payload.items.map((item, index) => (
              <section key={item.text} className="mb-3 last:mb-0">
                <h4 className="mb-1 text-xs font-medium text-muted-foreground">
                  {item.role === "user" ? <T>User</T> : <T>Assistant</T>}
                  {index === 0 ? (
                    <>
                      {" "}
                      · <T>Handoff header</T>
                    </>
                  ) : null}
                </h4>
                <PayloadText text={item.text} />
              </section>
            ))
          ) : (
            <>
              <PayloadText text={payload.context} />
              {payload.userPrompt === undefined ? null : (
                <section className="mt-3 border-t border-border/70 pt-3">
                  <h4 className="mb-1 text-xs font-medium text-muted-foreground">
                    <T>User prompt</T>
                  </h4>
                  <PayloadText text={payload.userPrompt} />
                </section>
              )}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function PayloadText({ text }: { readonly text: string }) {
  return (
    <pre className="font-mono text-xs whitespace-pre-wrap wrap-anywhere text-foreground select-text">
      {text}
    </pre>
  );
}
