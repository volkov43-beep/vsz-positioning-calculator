/** Format 1.0 uses positive, exactly representable integers for inputs and planning conditions. */
export function nextRevision(current: number): number | null {
  return Number.isSafeInteger(current) && current >= 1 && current < Number.MAX_SAFE_INTEGER ? current + 1 : null;
}

export const revisionLimitMessage = "Достигнут предел номера редакции. Правка отклонена. Можно скачать полный файл или сохранить испытание и создать отдельную копию исходных данных в разделе «Мои испытания».";
