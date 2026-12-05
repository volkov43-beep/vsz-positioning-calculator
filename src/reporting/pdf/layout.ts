import logo from "../../web/assets/vsz-round-print.png?inline";
import type { Content, CustomTableLayout, TDocumentDefinitions } from "pdfmake/interfaces";
import type { ReportSnapshot } from "../snapshot";

const ink = "#1B2430",
  headingInk = "#0F2440";
const layout: CustomTableLayout = {
  hLineWidth: () => 0.45,
  hLineColor: () => "#B8C2CF",
  vLineWidth: () => 0,
  paddingLeft: () => 5,
  paddingRight: () => 5,
  paddingTop: () => 3,
  paddingBottom: () => 3,
};
const textOf = (node: Element) => node.textContent ?? "";
// Only break unspaced identifiers/decimals that need it. Keep combining marks in other words shaped together.
function cell(text: string, header = false) {
  return {
    text,
    bold: header,
    color: header ? headingInk : ink,
    wordBreak: /\S{15}/u.test(text) ? ("break-all" as const) : ("normal" as const),
  };
}

function dataTable(table: HTMLTableElement): Content {
  const title = table.caption?.textContent ?? "";
  const rows = Array.from(table.rows);
  const headings = Array.from(rows[0].cells, textOf);
  const n = headings.length;
  const weights = headings.map((h) =>
    h === "№"
      ? 0.48
      : h === "ID"
        ? 0.85
        : h === "Подход"
          ? 0.76
          : h === "Характеристика" || h === "Все определяющие позиции"
            ? 2.6
            : 1.4,
  );
  const available = 841.89 - 72 - n * 10;
  const total = weights.reduce((a, b) => a + b, 0);
  return {
    margin: [0, 5, 0, 8],
    fontSize: 9,
    layout,
    unbreakable: !!table.querySelector("[data-metric]"),
    table: {
      widths: weights.map((w) => (available * w) / total),
      headerRows: 2,
      keepWithHeaderRows: 1,
      dontBreakRows: true,
      body: [
        [{ text: title, colSpan: n, bold: true, color: "white", fillColor: headingInk }, ...Array(n - 1).fill("")],
        ...rows.map((row, i) =>
          Array.from(row.cells, (c) => {
            // Dataset strings come from React text nodes, including the verbatim raw reading.
            const small = c.querySelector("small");
            const value = small ? c.firstChild?.textContent + "\n" + textOf(small) : textOf(c);
            return {
              ...cell(value, i === 0),
              fillColor: i === 0 ? "#E6EBF2" : i % 2 === 0 ? "#F2F5F9" : "white",
            };
          }),
        ),
      ],
    },
  };
}

function vector(el: Element, width: number): Content {
  const svg = el.cloneNode(true) as SVGElement;
  svg.setAttribute("font-family", "DejaVu");
  svg.setAttribute("font-size", "12");
  svg.setAttribute("fill", ink);
  if (svg.classList.contains("plot")) {
    svg.setAttribute("width", "720");
    svg.setAttribute("height", "231");
  }
  svg.querySelectorAll("title").forEach((t) => t.remove());
  svg.querySelectorAll(".gridline").forEach((l) => l.setAttribute("stroke", "#D5DCE6"));
  return { svg: new svg.ownerDocument.defaultView!.XMLSerializer().serializeToString(svg), width };
}
function plot(el: Element): Content {
  const legend = Array.from(el.querySelectorAll(".legend li"), (li) => {
    const mark = li.querySelector("svg");
    return {
      columns: [...(mark ? [vector(mark, 22)] : []), { text: textOf(li), width: "*", fontSize: 9 }],
      columnGap: 4,
    };
  });
  const axis = Array.from(el.querySelectorAll(".eng-axis-values span"), textOf).join("     ");
  return {
    unbreakable: true,
    margin: [0, 6, 0, 6],
    stack: [
      { text: textOf(el.querySelector("h2")!), style: "section" },
      { text: axis, color: headingInk },
      {
        columns: [
          vector(el.querySelector("svg.plot")!, 564),
          {
            width: "*",
            margin: [5, 14, 0, 0],
            stack: legend.map((key) => ({ ...key, margin: [0, 2, 0, 2] })),
          },
        ],
        columnGap: 12,
      },
      { text: el.querySelector(".plot-note")?.textContent ?? "", color: headingInk },
    ],
  };
}

function blocks(el: Element): Content[] {
  if (el.matches(".eng-chart")) return [plot(el)];
  if (el.matches("table")) return [dataTable(el as HTMLTableElement)];
  if (el.matches(".eng-scroll-hint")) return [];
  if (el.matches("dl") && el.closest("details")) {
    const pairs = Array.from(el.children, (row) => [
      cell(textOf(row.querySelector("dt")!)),
      cell(textOf(row.querySelector("dd")!)),
    ]);
    const body = [];
    for (let i = 0; i < pairs.length; i += 2) body.push([...pairs[i], ...(pairs[i + 1] ?? ["", ""])]);
    return [
      {
        layout,
        margin: [0, 2, 0, 5],
        fontSize: 9,
        table: { widths: [146, "*", 146, "*"], dontBreakRows: true, body },
      },
    ];
  }
  if (el.matches("dl"))
    return [
      {
        layout,
        margin: [0, 2, 0, 6],
        table: {
          widths: [217, "*"],
          dontBreakRows: true,
          body: Array.from(el.children, (row) => [
            cell(textOf(row.querySelector("dt")!)),
            cell(textOf(row.querySelector("dd")!)),
          ]),
        },
      },
    ];
  if (el.matches("ul"))
    return [{ ul: Array.from(el.children, (li) => cell(textOf(li))), margin: [0, 2, 0, 5] }];
  if (el.matches(".eng-report > section:first-child > h2"))
    return [{ text: textOf(el), fontSize: 22, bold: true, color: ink, margin: [0, 7, 0, 6] }];
  if (el.matches(".paper-brand"))
    return [{ columns: [{ image: logo, width: 23 }, { text: textOf(el), color: headingInk, bold: true, fontSize: 10, margin: [0, 5, 0, 0] }], columnGap: 7, margin: [0, 2, 0, 1] }];
  if (el.matches("h2,h3,summary"))
    return [{ text: textOf(el), style: el.tagName === "H2" ? "section" : "subheading", headlineLevel: 2 }];
  if (el.matches("p,strong")) return [{ ...cell(textOf(el)), margin: [0, 2, 0, 4] }];
  return Array.from(el.children).flatMap(blocks);
}

export function pdfDefinition(snapshot: ReportSnapshot, article: Element): TDocumentDefinitions {
  if (article.getAttribute("data-report-id") !== snapshot.reportId) throw Error("Предпросмотр изменился.");
  const items = Array.from(article.children).flatMap(blocks);
  const synthetic = snapshot.origin.kind === "synthetic" ? " · Синтетические данные" : "";
  return {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [36, 40, 36, 42],
    info: {
      title: "Предварительный расчётный отчёт",
      subject: "ГОСТ 27843–2006 · " + snapshot.reportId,
      creator: "ВСЗ",
    },
    defaultStyle: { font: "DejaVu", fontSize: 10, lineHeight: 1.12, color: ink },
    styles: {
      section: { fontSize: 16, bold: true, color: ink, margin: [0, 9, 0, 5] },
      subheading: { fontSize: 11, bold: true, color: headingInk, margin: [0, 6, 0, 3] },
    },
    header: {
      margin: [36, 16, 36, 0],
      columns: [
        { text: "ВСЗ   /   ИНЖЕНЕРНЫЙ ОТЧЁТ", bold: true, color: "#A81F17" },
        { text: "ГОСТ 27843–2006", alignment: "right" },
      ],
      fontSize: 9,
    },
    footer: (page, count) => ({
      margin: [36, 10, 36, 0],
      fontSize: 8,
      color: ink,
      columns: [
        { text: "Демонстрационный расчёт" + synthetic, width: "*" },
        { text: snapshot.reportId, width: "auto" },
        { text: page + " / " + count, width: 65, alignment: "right" },
      ],
    }),
    pageBreakBefore: (node, following) =>
      !!node.headlineLevel && following.getFollowingNodesOnPage().length === 0,
    content: items,
  };
}
