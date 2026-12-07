import {execFileSync, spawnSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const gh = process.env.GEO_GH || "gh";
const environment = {...process.env, GH_PROMPT_DISABLED: "1"};
const run = (args, env = environment) => execFileSync(gh, args, {
  encoding: "utf8", env, windowsHide: true, timeout: 30_000, maxBuffer: 4 * 1024 * 1024,
});
if (!environment.GH_TOKEN && spawnSync(gh, ["auth", "status"], {env: environment, stdio: "ignore"}).status !== 0) {
  const result = spawnSync("git", ["credential", "fill"], {
    input: "protocol=https\nhost=github.com\n\n", encoding: "utf8",
    env: {...environment, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never"}, windowsHide: true, timeout: 12_000,
  });
  const token = result.stdout?.match(/^password=(.+)\r?$/m)?.[1];
  if (token) environment.GH_TOKEN = token;
}

const since = new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10);
const projects = {
  video: ["VideoCaptioner Links", "VideoCaptioner-Links", "Extract captions from Bilibili and YouTube, transcribe supported audio locally with SenseVoice, and export timestamped Markdown."],
  quota: ["Gemini Quota Monitor", "gemini-quota-monitor", "Show official Gemini usage and reset countdowns on the Gemini chat page."],
  prompt: ["AI Prompt Atom Combiner", "ai-prompt-atom-combiner", "Combine reusable prompt rules or presets and insert a replaceable block while preserving compatible chat drafts."],
};
const keywords = {
  bilibili: ["video"], subtitle: ["video"], gemini: ["quota"], userscript: ["prompt"],
  tampermonkey: ["prompt"], "chrome-extension": ["video", "quota"],
};
const sectionPatterns = {
  video: /bilibili|subtitles?|captions?|transcri|speech.to.text|video|multimedia|media players/i,
  quota: /gemini|browser extensions?|productivity|usage|quota/i,
  prompt: /userscripts?|tampermonkey|greasemonkey|prompt|chatgpt/i,
};
const targets = new Map();
const failures = [];
for (const [word, IDs] of Object.entries(keywords)) {
  try {
    const result = JSON.parse(run(["search", "repos", `awesome ${word}`, "--match", "name,description,readme",
      "--stars", ">500", "--archived=false", "--limit", "30",
      "--json", "fullName,name,url,description,pushedAt,stargazersCount,defaultBranch"]));
    for (const item of result) {
      if (!/^awesome[-_]/i.test(item.name) || item.pushedAt < since || item.stargazersCount <= 500) continue;
      if (!targets.has(item.fullName)) targets.set(item.fullName, {...item, ids: new Set()});
      for (const id of IDs) targets.get(item.fullName).ids.add(id);
    }
  } catch {
    failures.push(`Search failed for ${word}.`);
  }
}

function matchedFormat(markdown, pattern) {
  let heading = "";
  const lines = markdown.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const nextHeading = /^(#{2,6})\s+(.+?)\s*#*$/.exec(line);
    if (nextHeading) heading = nextHeading[2].replace(/<[^>]*>/g, "").trim();
    if (!pattern.test(heading) || /contents|index/i.test(heading)) continue;
    const details = lines.slice(index, index + 18).join("\n").match(
      /^(<details>\s*<!--[^>]*-->\s*<summary><a href="[^"]+">[^<]+<\/a>\s*-\s*[^<]+<\/summary><br>[\s\S]*?<\/details>)/m,
    );
    if (line.startsWith("<details>") && details) {
      return {heading, example: details[1].split("\n").slice(0, 2).join("\n"), render(name, url, text, slug) {
        const install = `https://raw.githubusercontent.com/anchoringpoint/${slug}/main/${slug}.user.js`;
        return `<details> <!-- ${name} -->
    <summary><a href="${url}">${name}</a> - ${text}</summary><br>
    <blockquote>
        💾 <a href="${install}">
            Install</a> /
        📖 <a href="${url}#readme">
            Readme</a> /
        🐛 <a href="${url}/issues">
            Report bug</a>
    </blockquote>
</details>`;
      }};
    }
    // Reuse a real entry and its separator, only in named, topical sections.
    const match = /^(\s*[-+*]\s+)\[([^\]]+)\]\((https?:\/\/[^ )]+)\)(\s+(?:[-–—:]\s+)|\s+:\s+)(\S.+)$/.exec(line);
    if (match) return {heading, example: line, render: (name, url, text) => match[1] + `[${name}](${url})` + match[4] + text};
    const bold = /^(\s*[-+*]\s+\*\*)\[([^\]]+)\]\((https?:\/\/[^ )]+)\)(\*\*\s+(?:[-–—:]\s+))(\S.+)$/.exec(line);
    if (bold) return {heading, example: line, render: (name, url, text) => bold[1] + `[${name}](${url})` + bold[4] + text};
  }
  return null;
}

const output = ["# Awesome list candidates and draft contributions", "",
  `Filters: awesome-* repos, over 500 stars, and pushed since ${since}. Suggestions require editorial review; confirm eligibility and placement in the linked repository before submitting.`, ""];
const suggestions = [];
const unformatted = [];
for (const target of [...targets.values()].sort((a,b) => b.stargazersCount - a.stargazersCount).slice(0, 18)) {
  let readme;
  try {
    readme = JSON.parse(run(["api", `repos/${target.fullName}/readme`]));
  } catch {
    failures.push(`README unavailable for ${target.fullName}.`);
    continue;
  }
  const markdown = Buffer.from(readme.content, "base64").toString("utf8");
  const snippets = [];
  for (const id of target.ids) {
    if (id === "quota" && /gemini[- ]cli|gemini protocol/i.test(`${target.name} ${target.description}`)) continue;
    const [label, slug, description] = projects[id];
    const link = `https://github.com/anchoringpoint/${slug}`;
    if (markdown.toLowerCase().includes(link.toLowerCase())) continue;
    const format = matchedFormat(markdown, sectionPatterns[id]);
    if (!format) continue;
    const edit = `${target.url}/edit/${encodeURIComponent(target.defaultBranch)}/${readme.path.split("/").map(encodeURIComponent).join("/")}`;
    let guide = "";
    if (target.fullName === "awesome-scripts/awesome-userscripts") {
      guide = `\nBefore submitting: [Follow CONTRIBUTING](${target.url}/blob/${target.defaultBranch}/CONTRIBUTING.md), insert alphabetically, and record the browser and userscript manager you tested.\n`;
    } else if (target.fullName === "taishi-i/awesome-ChatGPT-repositories" && id === "prompt") {
      guide = `\n[Contribution guidelines](${target.url}/blob/${target.defaultBranch}/contributing.md) also request an entry in the matching project stats table. Add this row to the English README only:\n\n\`\`\`markdown\n|[${label}](${link})|JavaScript|MIT License|![GitHub Repo stars](https://img.shields.io/github/stars/anchoringpoint/${slug}?style=social)|\n\`\`\`\n`;
    }
    snippets.push(`### ${label}\n\nSection: **${format.heading}**. [README](${readme.html_url}) · [Edit or fork](${edit}).\n\nExisting entry:\n\n\`\`\`markdown\n${format.example}\n\`\`\`\n\nProposed PR title: Add ${label}\n\nProposed entry:\n\n\`\`\`markdown\n${format.render(label, link, description, slug)}\n\`\`\`\n\nProposed PR body: Add [${label}](${link}) to the ${format.heading} section. ${description}\n${guide}`);
  }
  const heading = `[${target.fullName}](${target.url}) · ${target.stargazersCount.toLocaleString("en-US")} stars · pushed ${target.pushedAt.slice(0,10)}`;
  if (snippets.length) {
    suggestions.push(target.fullName);
    output.push(`## ${heading}`, "", ...snippets);
  } else unformatted.push(`- ${heading} · no matching section and supported entry format found, or already listed.`);
}
if (!suggestions.length) output.push("No PR drafts matched the evidence and filters.", "");
if (unformatted.length) output.push("## Candidates needing manual review", "", ...unformatted, "");
if (failures.length) output.push("## Search or download errors", "", ...failures.map(message => `- ${message}`), "");
const report = fileURLToPath(new URL("../awesome-pr-ready.md", import.meta.url));
writeFileSync(report, output.join("\n"), "utf8");
console.log(`Prepared ${suggestions.length} list(s): ${suggestions.join(", ")}. Report: ${report}`);
if (failures.length) console.error(failures.join("\n"));
if (failures.length === Object.keys(keywords).length) process.exitCode = 1;
