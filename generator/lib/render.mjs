// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Injects the graph data into template.html. The JSON goes into a
// <script type="application/json"> block; "<" is escaped so no payload can
// close the script element.
import fs from 'node:fs';

const PLACEHOLDER = '/*__GRAPH_DATA__*/';

export function renderHtml(templatePath, data) {
  const template = fs.readFileSync(templatePath, 'utf8');
  if (!template.includes(PLACEHOLDER)) throw new Error(`template is missing the ${PLACEHOLDER} placeholder`);
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  const json = JSON.stringify(data).replace(/</g, '\\u003c').split(LS).join('\\u2028').split(PS).join('\\u2029');
  const title = `${data.meta.title} · ${data.meta.imageTag}`;
  return template.replace(PLACEHOLDER, () => json).replace(/__PAGE_TITLE__/g, () => title);
}
