import { useLayoutEffect, useRef, useState } from "react";
import type { Command, Issue, Port, Target } from "./contract";

export type Go = (to: Target, back?: Target | null) => void;
export function usePort(port: Port) {
  const sequence = useRef(0);
  const [error, report] = useState<{ stamp: string; message: string; issues: readonly Issue[] }>();
  useLayoutEffect(() => {
    report(undefined);
    return () => { sequence.current++; };
  }, [port.key, port.stamp]);
  async function invoke(command: Command, applied?: () => void) {
    const id = ++sequence.current;
    report(undefined);
    try {
      const reply = await port.send(command);
      if (id !== sequence.current) return;
      if (reply.status === "applied" && reply.stamp === command.stamp) return applied?.();
      if (reply.status === "cancelled") return;
      const message = reply.status === "conflict" ? "Сохранённая версия изменилась. Сверьте запись." :
        reply.stamp !== command.stamp || reply.status === "stale" ? "Данные изменились. Вернитесь к текущему расчёту." :
        "Действие недоступно. Проверьте исходные данные.";
      report({ stamp: command.stamp, message, issues: reply.issues });
    } catch {
      if (id === sequence.current) report({ stamp: command.stamp, message: "Сбой проверки. Повторите действие.", issues: [] });
    }
  }
  const { key, stamp } = port;
  const go: Go = (target, back = null) => void invoke({ key, stamp, type: "go", payload: { target, back } });
  function send(type: "preview" | "legacyReport" | "return", applied?: () => void) {
    void invoke({ key, stamp, type, payload: null }, applied);
  }
  const notice = error?.stamp === stamp && <div role="alert" className="v6-warning">
    {error.message}<Issues items={error.issues} go={go} />
  </div>;
  return { go, send, notice };
}

export function Issues({items, go}: {items: readonly Issue[]; go: Go}) {
  return <>{items.map((x,i) => <p key={i}>{x.reason} <button type="button" onClick={() => go(x.target)}>
    {x.fix} · раздел {Number(x.target.tab.slice(1))}</button></p>)}</>;
}
