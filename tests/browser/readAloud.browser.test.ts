import assert from "node:assert/strict";
import test from "node:test";
import { transformFileAsync } from "@babel/core";
import { build } from "esbuild";
import { launchBrowser } from "./launchBrowser.ts";

test("compiled Read Aloud follows frame changes and recovers from a failed voice request", async (t) => {
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
        import { createRoot } from "react-dom/client";
        import { FramePluginProvider } from "./src/plugins/FramePluginProvider.tsx";
        import { readAloudPlugin, useReadAloud } from "./src/plugins/read-aloud/index.ts";

        function Controls() {
          const reader = useReadAloud();
          if (!reader) return null;
          return <>
            <button onClick={reader.openBar}>Open</button>
            <button onClick={reader.next}>Next</button>
            <button onClick={() => reader.setSpeed(1.5)}>Faster</button>
            <button onClick={() => reader.updateServerConfig("https://tts.example.org", "")}>Connect</button>
            <button onClick={reader.reloadVoices}>Retry</button>
            <p>{reader.voicesLoading ? "Loading" : reader.voicesError ?? reader.voices[0]?.id}</p>
            <output>{reader.open ? reader.currentSentence?.text : "closed"}</output>
            <span>{reader.speed}</span>
          </>;
        }

        const root = createRoot(document.querySelector("main"));
        const plugins = [readAloudPlugin];
        window.showFrame = index => {
          const doc = document.querySelectorAll("iframe")[index]?.contentDocument ?? null;
          const host = { document: doc, root: doc?.body ?? null, pageUrl: location.href };
          root.render(<FramePluginProvider plugins={plugins} host={host}><Controls /></FramePluginProvider>);
        };
        window.showFrame(0);
      `,
    },
    plugins: [{
      name: "compile-read-aloud",
      setup(builder) {
        builder.onLoad({ filter: /read-aloud[\\/]index\.ts$/ }, async ({ path }) => {
          const transformed = await transformFileAsync(path, {
            parserOpts: { plugins: ["typescript"] },
            plugins: ["babel-plugin-react-compiler"],
          });
          assert.ok(transformed?.code);
          assert.match(transformed.code, /react\/compiler-runtime/);
          return { contents: transformed.code, loader: "ts" };
        });
      },
    }],
    bundle: true,
    jsx: "automatic",
    write: false,
  });

  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let requests = 0;
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === "https://annotator.test/api/tts/voices") {
      return ++requests === 1
        ? route.fulfill({ status: 503, json: { error: "Voices unavailable" } })
        : route.fulfill({ json: { voices: ["Example voice"] } });
    }
    if (url !== "https://annotator.test/") return route.abort();
    // Keep the first sentence below the reader's 56px toolbar margin.
    return route.fulfill({
      contentType: "text/html",
      body: `<main></main>
        <iframe srcdoc="<body style='padding-top:60px'><p>First paragraph.</p><p>Second paragraph.</p>"></iframe>
        <iframe srcdoc="<p>New document.</p>"></iframe>`,
    });
  });
  await page.goto("https://annotator.test/");
  await page.addScriptTag({ content: result.outputFiles[0].text });
  await page.getByText("Open", { exact: true }).click();
  await page.getByText("First paragraph.", { exact: true }).waitFor();
  await page.getByText("Next", { exact: true }).click();
  await page.getByText("Second paragraph.", { exact: true }).waitFor();
  await page.getByText("Faster", { exact: true }).click();
  await page.evaluate("window.showFrame(1)");
  await page.getByText("New document.", { exact: true }).waitFor();
  assert.equal(await page.locator("main span").textContent(), "1.5");
  await page.getByText("Connect", { exact: true }).click();
  await page.getByText("Voices unavailable", { exact: true }).waitFor();
  await page.getByText("Retry", { exact: true }).click();
  await page.getByText("Example voice", { exact: true }).waitFor();
  assert.equal(requests, 2);
  assert.deepEqual(errors, []);
});
