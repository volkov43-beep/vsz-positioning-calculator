// ВСЗ · UX-03Г.4 и Г.5 · v1. Только типы представления, без кода и формата хранения.
export type TabId = "T01" | "T02" | "T03" | "T04" | "T05" | "T06" | "T07";
export type GroupId = "general" | "instruments" | "corrections" | "regime" | "environment";
export type RequiredGroup = "title" | "date" | "model" | "serial";
export type EntryMode = "deviation" | "achieved";
export type FieldView = Readonly<{
  id: string; key: string; groupId: GroupId; label: string; raw: string;
  kind: "text" | "long" | "date" | "time" | "decimal" | "choice" | "link";
  requiredGroup?: RequiredGroup; visible: boolean; readOnly?: boolean;
  unit?: string; hint?: string; error?: string; target?: TabId; secondary?: boolean;
  options?: readonly Readonly<{ value: string; label: string }>[];
}>;
export type RepeaterView = Readonly<{
  id: string; label: string; groupId: GroupId; addLabel: string;
  rows: readonly Readonly<{ id: string; label: string; fields: readonly FieldView[] }>[];
}>;
export type FactView = Readonly<{
  id: string; label: string; status: "confirmed" | "unknown" | "deviation" | "na";
  note?: string; tab: "T04" | "T05"; fieldId?: string;
}>;
export type FormView = Readonly<{
  trialId: string; revision: string; title: string; axis: string; training: boolean;
  entryMode: EntryMode | null; saveLabel: string; editionLabel: string;
  fields: readonly FieldView[]; repeaters: readonly RepeaterView[]; facts: readonly FactView[];
  missing: readonly Readonly<{ group: RequiredGroup; fieldId: string; message: string }>[];
  statuses: Readonly<Record<"calculation" | "method" | "uncertainty" | "document",
    Readonly<{ label: string; reasons: readonly string[] }>>>;
}>;
export type FormEdit =
  | { type: "edit"; fieldId: string; raw: string }
  | { type: "addRow"; repeaterId: string }
  | { type: "removeRow"; repeaterId: string; rowId: string };
export type FormCommand = Readonly<{
  trialId: string; revision: string; edit: FormEdit;
}>;
export type UiAction =
  | { type: "form"; command: FormCommand }
  | { type: "go"; tab: TabId; fieldId?: string }
  | { type: "return" }
  | { type: "tool"; name: "new" | "open" | "save" | "transfer" | "trials" | "history" | "example" | "continue" };
export type UiProps = Readonly<{
  view: FormView; active: TabId; focusId?: string; canReturn: boolean;
  onAction: (action: UiAction) => void;
}>;
