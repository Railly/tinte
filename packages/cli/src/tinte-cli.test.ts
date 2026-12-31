import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TinteCLI } from "./tinte-cli";

let sandbox: string;
let cli: TinteCLI;
const envNames = ["TMPDIR", "TEMP", "TMP"] as const;
let originalEnv: Partial<Record<(typeof envNames)[number], string | undefined>>;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "tinte-installer-"));
  originalEnv = {};
  for (const name of envNames) {
    originalEnv[name] = process.env[name];
    process.env[name] = sandbox;
  }
  if (tmpdir() !== sandbox) throw new Error("temp directory not isolated");
  cli = new TinteCLI();
});

afterEach(() => {
  for (const name of envNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(sandbox, { recursive: true, force: true });
});

const block = {
  bg: "#ffffff",
  bg_2: "#fafafa",
  ui: "#dddddd",
  ui_2: "#cccccc",
  ui_3: "#bbbbbb",
  tx: "#111111",
  tx_2: "#444444",
  tx_3: "#777777",
  pr: "#3366ff",
  sc: "#222222",
  ac_1: "#228833",
  ac_2: "#aa7700",
  ac_3: "#cc3344",
};
const theme = {
  light: block,
  dark: { ...block, bg: "#111111", tx: "#ffffff" },
};

describe("TinteCLI quick install", () => {
  it("reads a local JSON theme and forwards its name, overrides, and options", async () => {
    const path = join(sandbox, "local.json");
    const overrides = { colors: { "editor.background": "#222222" } };
    writeFileSync(
      path,
      JSON.stringify({
        rawTheme: theme,
        displayName: "Local sample",
        overrides: { vscode: overrides },
      }),
    );
    const install = spyOn(cli, "installTheme").mockResolvedValue(
      "installed.vsix",
    );
    try {
      expect(
        await cli.quick(path, { editor: "cursor", variant: "light" }),
      ).toBe("installed.vsix");
      expect(install).toHaveBeenCalledWith(
        theme,
        "Local sample",
        { editor: "cursor", variant: "light" },
        overrides,
      );
    } finally {
      install.mockRestore();
    }
  });

  it("resolves a slug to the theme endpoint and forwards returned data", async () => {
    const requests = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ rawTheme: theme, name: "Remote sample" })),
    );
    const install = spyOn(cli, "installTheme").mockResolvedValue(
      "installed.vsix",
    );
    try {
      expect(await cli.quick("sample", { editor: "code" })).toBe(
        "installed.vsix",
      );
      expect(requests).toHaveBeenCalledWith(
        "https://www.tinte.dev/api/themes/slug/sample",
      );
      expect(install).toHaveBeenCalledWith(
        theme,
        "Remote sample",
        { editor: "code" },
        undefined,
      );
    } finally {
      install.mockRestore();
      requests.mockRestore();
    }
  });

  it("preserves full URLs and does not install when the fetch fails", async () => {
    const requests = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 404, statusText: "Not Found" }),
    );
    const install = spyOn(cli, "installTheme").mockResolvedValue(
      "installed.vsix",
    );
    try {
      const url = "https://example.invalid/theme";
      await expect(cli.quick(url)).rejects.toThrow(
        "Failed to fetch theme: Not Found",
      );
      expect(requests).toHaveBeenCalledWith(url);
      expect(install).not.toHaveBeenCalled();
    } finally {
      install.mockRestore();
      requests.mockRestore();
    }
  });
});

describe("TinteCLI list and cleanup", () => {
  it("lists only JSON themes in the isolated Zed directory", () => {
    // Bun may cache homedir() at process startup, so run with a separate HOME.
    const runList = () => {
      const result = Bun.spawnSync(
        [
          process.execPath,
          "-e",
          `import { homedir } from "node:os";
           import { TinteCLI } from "./src/tinte-cli";
           if (homedir() !== process.env.TINTE_TEST_HOME) throw new Error("home not isolated");
           console.log(JSON.stringify(new TinteCLI().listInstalled("zed")));`,
        ],
        {
          cwd: join(import.meta.dir, ".."),
          env: {
            ...process.env,
            HOME: sandbox,
            USERPROFILE: sandbox,
            TINTE_TEST_HOME: sandbox,
          },
        },
      );
      expect(result.exitCode).toBe(0);
      return JSON.parse(result.stdout.toString());
    };
    expect(runList()).toEqual([]);
    const dir = join(sandbox, ".config", "zed", "themes");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "sample.json"), "{}");
    writeFileSync(join(dir, "notes.txt"), "keep");
    expect(runList()).toEqual(["sample"]);
  });

  it("removes cached VSIX files without deleting other files", () => {
    const dir = join(sandbox, "tinte-themes");
    const cache = join(dir, "sample-dark.vsix");
    const keep = join(dir, "notes.txt");
    writeFileSync(cache, "fake extension");
    writeFileSync(keep, "keep");
    cli.cleanup();
    expect(existsSync(cache)).toBe(false);
    expect(existsSync(keep)).toBe(true);
    // Repeating cleanup is safe when there are no more VSIX files.
    cli.cleanup();
    expect(existsSync(keep)).toBe(true);
  });
});
