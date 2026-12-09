import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

const DEFAULT_ENDPOINT = "https://t.syruvia.com/api/survey";

export default function extension() {
  render(<Survey />, document.body);
}

function Survey() {
  const endpoint = (shopify.settings.value.endpoint as string) || DEFAULT_ENDPOINT;
  const orderId = shopify.orderConfirmation.value?.order?.id;
  const [q, setQ] = useState<{ question: string; options: string[] } | null>(null);
  const [answer, setAnswer] = useState<string>("");
  const [other, setOther] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");

  useEffect(() => {
    fetch(endpoint).then((r) => r.json()).then(setQ).catch(() => setQ(null));
  }, [endpoint]);

  if (!q || !orderId) return null;
  if (state === "done") {
    return <s-banner tone="success">Thanks! That helps us a lot.</s-banner>;
  }

  async function send() {
    if (!answer) return;
    setState("sending");
    try {
      const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderId, answer, other }) });
      setState(r.ok ? "done" : "error");
    } catch { setState("error"); }
  }

  return (
    <s-section heading={q.question}>
      <s-stack gap="base">
        <s-choice-list name="heard" onChange={(e: Event) => setAnswer(((e.currentTarget as unknown as { values: string[] }).values)[0] ?? "")}>
          {q.options.map((o) => <s-choice key={o} value={o} selected={answer === o}>{o}</s-choice>)}
        </s-choice-list>
        {answer === "Other" && <s-text-field label="Where?" value={other} onInput={(e: Event) => setOther((e.currentTarget as HTMLInputElement).value)} />}
        {state === "error" && <s-text tone="critical">Could not send. Please try again.</s-text>}
        <s-button variant="primary" disabled={!answer} loading={state === "sending"} onClick={send}>Submit</s-button>
      </s-stack>
    </s-section>
  );
}
