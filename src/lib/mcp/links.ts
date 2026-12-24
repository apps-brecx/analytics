// Links that open an AI app with our address already filled in. Every app still asks the person to confirm.
//   Claude   https://claude.com/docs/connectors/building/directory-vs-custom (the second address adds it for a whole company)
//   Cursor   https://cursor.com/docs/mcp/install-links
//   VS Code  https://code.visualstudio.com/api/extension-guides/ai/mcp
// ChatGPT has no such link (checked 2026-12-24), so its button copies the address and opens the page to paste it on.
const NAME = "Syruvia Analytics";

const claude = (page: string, address: string) => `https://claude.ai/${page}/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(NAME)}&connectorUrl=${encodeURIComponent(address)}`;
export const claudeLink = (address: string) => claude("customize", address);
export const claudeCompanyLink = (address: string) => claude("admin-settings", address);
export const cursorLink = (address: string) => `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(NAME)}&config=${encodeURIComponent(btoa(JSON.stringify({ url: address })))}`;
export const vscodeLink = (address: string) => `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: NAME, type: "http", url: address }))}`;
export const CHATGPT_PAGE = "https://chatgpt.com/plugins";
