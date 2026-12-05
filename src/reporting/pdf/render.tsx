import pdfMake from "pdfmake/build/pdfmake";
import regular from "dejavu-fonts-ttf/ttf/DejaVuSans.ttf?inline";
import fontLicense from "dejavu-fonts-ttf/LICENSE?raw";
import bold from "dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf?inline";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Report } from "../../web/Results";
import type { ReportSnapshot } from "../snapshot";
import { requireIssuableSnapshot } from "./export";
import { pdfDefinition } from "./layout";

let fontsReady = false;
export async function pdfBlob(snapshot: ReportSnapshot) {
  requireIssuableSnapshot(snapshot);
  if (!fontsReady) {
    pdfMake.addVirtualFileSystem({
      "Report.ttf": regular.split(",")[1],
      "ReportBold.ttf": bold.split(",")[1],
    });
    pdfMake.addFonts({
      DejaVu: {
        normal: "Report.ttf",
        bold: "ReportBold.ttf",
        italics: "Report.ttf",
        bolditalics: "ReportBold.ttf",
      },
    });
    pdfMake.setUrlAccessPolicy(() => false);
    fontsReady = true;
  }
  // Render the same component from the frozen snapshot, independently of the live DOM and its open controls.
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<Report snapshot={snapshot} />));
    const definition = pdfDefinition(snapshot, host.querySelector("article")!);
    const info = { ...definition.info, FontLicense: fontLicense };
    return await pdfMake.createPdf({ ...definition, info }).getBlob();
  } finally {
    root.unmount();
  }
}
