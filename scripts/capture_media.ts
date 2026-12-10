//===----------------------------------------------------------------------===//
//
// This source file is part of the VS Code Swift open source project
//
// Copyright (c) 2026 the VS Code Swift project authors
// Licensed under Apache License v2.0
//
// See LICENSE.txt for license information
// See CONTRIBUTORS.txt for the list of VS Code Swift project authors
//
// SPDX-License-Identifier: Apache-2.0
//
//===----------------------------------------------------------------------===//
/* eslint-disable no-console */
// Captures the screenshots and GIFs used in the README and the welcome walkthrough by driving a
// real copy of VS Code with the extension installed.
//
// Usage: npm run capture-media -- [--only <name>[,<name>...]]
//
// Captures replace the files in assets/, so that git shows how they've changed. Logs and files
// for reviewing captures are saved to the .media-capture folder, which git ignores.
//
// Set VSCODE_SWIFT_VSIX to capture with an existing VSIX instead of building one, and
// VSCODE_EXECUTABLE_PATH to use an existing installation of VS Code.
import { execFile, spawn } from "child_process";
import { appendFile, cp, mkdir, readFile, rm, rmdir, stat } from "fs/promises";
import * as path from "path";
import { promisify } from "util";

import {
    exec,
    getExtensionVersion,
    getRootDirectory,
    main,
    packageExtension,
    withTemporaryDirectory,
} from "./lib/utilities";
import { Projects, SOURCE_DIR, newSourceFolder } from "./media/projects";
import { scenarios } from "./media/scenarios";
import { Scenario } from "./media/scenarios/scenario";
import {
    installExtensions,
    isExtensionInstalled,
    launchVSCode,
    resolveVSCodeExecutable,
} from "./media/vscode";
import { Workbench } from "./media/workbench";

const LLDB_DAP_EXTENSION = "llvm-vs-code-extensions.lldb-dap";

interface Options {
    only?: string[];
}

function parseOptions(args: string[]): Options {
    const options: Options = {};
    for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === "--only" && index + 1 < args.length) {
            options.only = args[++index].split(",");
        } else {
            throw new Error(`Unknown argument '${arg}'.`);
        }
    }
    return options;
}

function selectScenarios(only: string[] | undefined): Scenario[] {
    if (only === undefined) {
        return scenarios;
    }
    const names = scenarios.map(scenario => scenario.name);
    const unknown = only.filter(name => !names.includes(name));
    if (unknown.length > 0) {
        throw new Error(`Unknown scenario '${unknown[0]}'. Choose from: ${names.join(", ")}.`);
    }
    return scenarios.filter(scenario => only.includes(scenario.name));
}

/**
 * Returns where to create the temporary directory for a capture run. VS Code creates a socket in
 * its user data directory, and socket paths are limited to about 100 characters on macOS and
 * Linux. The system's temporary directory on macOS is too deep for that, so use /tmp instead.
 */
function temporaryDirectoryPrefix(): string {
    const prefix = "vscode-swift-media-";
    return process.platform === "win32" ? prefix : path.join("/tmp", prefix);
}

/** Builds a VSIX of the extension in this repository and returns its path. */
async function buildExtension(): Promise<string> {
    const manifest = JSON.parse(
        await readFile(path.join(getRootDirectory(), "package.json"), "utf8")
    );
    const version = await getExtensionVersion();
    const devVersion = `${version.major}.${version.minor}.${version.patch}-dev`;
    await packageExtension(devVersion);
    return path.join(getRootDirectory(), `${manifest.name}-${devVersion}.vsix`);
}

/** Returns where the swift command is found and its version, which the extension will also use. */
async function describeSwift(): Promise<string> {
    const run = promisify(execFile);
    const { stdout: location } = await run("which", ["swift"]);
    const { stdout: version } = await run("swift", ["--version"]);
    return `${location.trim()} (${version.split("\n")[0].trim()})`;
}

/** Losslessly recompresses PNGs with oxipng if it's installed. */
async function optimizePng(file: string, log: (message: string) => Promise<void>): Promise<void> {
    try {
        await exec("oxipng", ["--opt", "4", "--strip", "safe", "--quiet", file]);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            await log("oxipng isn't installed, so PNGs weren't optimized.");
            return;
        }
        throw error;
    }
}

/** What every scenario in a capture run shares. */
interface CaptureEnvironment {
    executable: string;
    extensionsDir: string;
    projects: Projects;
    tempDir: string;
    /** The folder, ignored by git, for logs and files for reviewing captures. */
    scratchDir: string;
    log: (message: string) => Promise<void>;
}

/** Captures one scenario in its own VS Code window, returning whether it succeeded. */
async function captureScenario(
    scenario: Scenario,
    environment: CaptureEnvironment
): Promise<boolean> {
    const { executable, extensionsDir, projects, tempDir, scratchDir, log } = environment;
    const output = path.join(getRootDirectory(), scenario.asset);
    await mkdir(path.dirname(output), { recursive: true });
    const userDataDir = path.join(tempDir, `user-data-${scenario.name}`);
    const screenshot = path.join(scratchDir, `failure-${scenario.name}.png`);
    await rm(screenshot, { force: true });
    const scenarioFolders: string[] = [];
    await log(`Capturing ${scenario.name}...`);
    const started = Date.now();
    let vscode: Awaited<ReturnType<typeof launchVSCode>> | undefined;
    try {
        const workspace =
            scenario.project !== undefined ? await projects.folder(scenario.project) : undefined;
        await log(`  Workspace: ${workspace ?? "none"}`);
        vscode = await launchVSCode({
            executable,
            extensionsDir,
            userDataDir,
            workspace,
            settings: scenario.settings,
            log: message => void log(message),
        });
        const { page } = vscode;
        page.on("console", message => {
            if (message.type() === "error") {
                void log(`  [console] ${message.text()}`);
            }
        });
        const workbench = new Workbench(page);
        if (scenario.sidebarWidth !== undefined) {
            await workbench.setSidebarWidth(scenario.sidebarWidth);
        }
        await scenario.run({
            page,
            workbench,
            output,
            reviewDir: scratchDir,
            newSourceFolder: async name => {
                const folder = await newSourceFolder(name);
                scenarioFolders.push(folder);
                return folder;
            },
        });
        // Fail, rather than keep a capture of the wrong size, if the window changed size.
        await vscode.checkSize();
        if (output.endsWith(".png")) {
            await optimizePng(output, log);
        }
        const { size } = await stat(output);
        const seconds = ((Date.now() - started) / 1000).toFixed(0);
        await log(`  Saved ${output} (${(size / 1024).toFixed(0)} KB) in ${seconds}s.`);
        return true;
    } catch (error) {
        await log(`  Failed: ${error instanceof Error ? error.stack : error}`);
        await vscode?.page.screenshot({ path: screenshot }).catch(() => {});
        await log(`  Saved a screenshot of the window to ${screenshot}.`);
        return false;
    } finally {
        await vscode?.app.close().catch(() => {});
        for (const folder of scenarioFolders) {
            await rm(folder, { force: true, recursive: true });
        }
        // Keep VS Code's logs, which include the Swift extension's output, for review.
        const logsDir = path.join(scratchDir, `logs-${scenario.name}`);
        await rm(logsDir, { force: true, recursive: true });
        await cp(path.join(userDataDir, "logs"), logsDir, { recursive: true }).catch(() => {});
        await log(`  Saved VS Code's logs to ${logsDir}.`);
    }
}

/**
 * Stops the computer sleeping, or turning off its display, until this process exits. A capture
 * run takes several minutes, and sleep closes VS Code's window partway through a recording.
 */
function preventSleep() {
    const [command, ...args] =
        process.platform === "darwin"
            ? ["/usr/bin/caffeinate", "-d", "-i", "-w", String(process.pid)]
            : [
                  "/usr/bin/systemd-inhibit",
                  "--what=idle:sleep",
                  "--who=capture-media",
                  "--why=Capturing screenshots and recordings",
                  "/usr/bin/tail",
                  `--pid=${process.pid}`,
                  "-f",
                  "/dev/null",
              ];
    spawn(command, args, { stdio: "ignore" })
        .on("error", error =>
            console.warn(`Couldn't stop the computer sleeping during the capture: ${error}`)
        )
        .unref();
}

main(async () => {
    preventSleep();
    const options = parseOptions(process.argv.slice(2));
    const selected = selectScenarios(options.only);
    const scratchDir = path.join(getRootDirectory(), ".media-capture");
    await mkdir(scratchDir, { recursive: true });
    const logFile = path.join(scratchDir, "capture.log");
    await rm(logFile, { force: true });
    const log = async (message: string) => {
        console.log(message);
        await appendFile(logFile, `[${new Date().toISOString()}] ${message}\n`);
    };

    const failures: string[] = [];
    await withTemporaryDirectory(temporaryDirectoryPrefix(), async tempDir => {
        const executable = await resolveVSCodeExecutable();
        await log(`VS Code: ${executable}`);
        const vsix = process.env["VSCODE_SWIFT_VSIX"] ?? (await buildExtension());
        await log(`Extension: ${vsix}`);
        // Reuse installed extensions between runs, so that only the first run needs to download
        // LLDB DAP from the Marketplace. The Swift extension is reinstalled every time.
        const extensionsDir = path.join(getRootDirectory(), ".vscode-test", "capture-extensions");
        const downloads = (await isExtensionInstalled(extensionsDir, LLDB_DAP_EXTENSION))
            ? []
            : [LLDB_DAP_EXTENSION];
        await installExtensions(executable, extensionsDir, [...downloads, vsix]);
        const swift = await describeSwift();
        await log(`Swift: ${swift}`);
        if (swift.includes(`${path.sep}.swiftly${path.sep}`)) {
            await log(
                "Warning: this toolchain is managed by swiftly. Recordings that include failing " +
                    "tests will show swiftly's RunProgramError output, so use a toolchain that " +
                    "isn't managed by swiftly for captures you intend to publish."
            );
        }
        const projects = new Projects(
            path.join(getRootDirectory(), ".vscode-test", "capture-projects"),
            log
        );

        const environment: CaptureEnvironment = {
            executable,
            extensionsDir,
            projects,
            tempDir,
            scratchDir,
            log,
        };
        // Fails if the folder exists, so that the run never uses or removes someone's own folder.
        await mkdir(SOURCE_DIR);
        try {
            for (const scenario of selected) {
                if (!(await captureScenario(scenario, environment))) {
                    failures.push(scenario.name);
                }
            }
        } finally {
            await projects.remove();
            // Fails if anything is left in the folder, rather than removing what isn't known.
            await rmdir(SOURCE_DIR);
        }
    });

    if (failures.length > 0) {
        throw new Error(`Failed to capture: ${failures.join(", ")}. See ${logFile}.`);
    }
});
