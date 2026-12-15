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
// See scripts/media/README.md for what it needs, the folders it uses, and troubleshooting.
//
// Captures replace the files in assets/, so that git shows how they've changed. Logs and files
// for reviewing captures are saved to the .media-capture folder, which git ignores.
//
// Set VSCODE_SWIFT_VSIX to capture with an existing VSIX instead of building one, and
// VSCODE_EXECUTABLE_PATH to use an existing installation of VS Code.
import { execFile, spawn } from "child_process";
import { rmSync, rmdirSync } from "fs";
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
import { CaptureError, wrapForTerminal } from "./media/errors";
import { checkDebugger, checkPrerequisites, findExecutable } from "./media/preflight";
import {
    Projects,
    SOURCE_DIR,
    newSourceFolder,
    removeSourceFolder,
    removeSourceFoldersSync,
} from "./media/projects";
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
    const location = await findExecutable("swift");
    const { stdout: version } = await run("swift", ["--version"]);
    return `${location} (${version.split("\n")[0].trim()})`;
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
    /** Reports progress, in the terminal and the log file. */
    log: (message: string) => Promise<void>;
    /** Records details, such as VS Code's output, in the log file only. */
    detail: (message: string) => Promise<void>;
    /** The debugger check for each project folder, so that it only runs once per project. */
    debuggerChecks: Map<string, Promise<void>>;
}

/** What a scenario saved. */
interface Capture {
    /** The file, relative to the repository root. */
    file: string;
    bytes: number;
    seconds: number;
}

/** Captures one scenario in its own VS Code window, returning what it saved if it succeeded. */
async function captureScenario(
    scenario: Scenario,
    environment: CaptureEnvironment
): Promise<Capture | undefined> {
    const { executable, extensionsDir, projects, tempDir, scratchDir, log, detail } = environment;
    const { debuggerChecks } = environment;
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
        if (workspace !== undefined && scenario.debuggedProduct !== undefined) {
            let check = debuggerChecks.get(workspace);
            if (check === undefined) {
                await log(`  Checking that LLDB can run ${scenario.debuggedProduct}...`);
                check = checkDebugger(workspace, scenario.debuggedProduct);
                debuggerChecks.set(workspace, check);
            }
            await check;
        }
        vscode = await launchVSCode({
            executable,
            extensionsDir,
            userDataDir,
            workspace,
            settings: scenario.settings,
            log: message => void detail(message),
        });
        const { page } = vscode;
        page.on("console", message => {
            if (message.type() === "error") {
                void detail(`  [console] ${message.text()}`);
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
        const capture: Capture = {
            file: path.relative(getRootDirectory(), output),
            bytes: (await stat(output)).size,
            seconds: Math.round((Date.now() - started) / 1000),
        };
        await log(`  Saved ${capture.file} (${formatSize(capture.bytes)}) in ${capture.seconds}s.`);
        return capture;
    } catch (error) {
        if (error instanceof CaptureError) {
            // The computer can't capture anything, so stop rather than try every scenario.
            await log(`  Failed: ${error.message}`);
            throw error;
        }
        await log(`  Failed: ${error instanceof Error ? error.stack : error}`);
        await vscode?.page.screenshot({ path: screenshot }).catch(() => {});
        await log(`  Saved a screenshot of the window to ${screenshot}.`);
        return undefined;
    } finally {
        await vscode?.app.close().catch(() => {});
        for (const folder of scenarioFolders) {
            await removeSourceFolder(folder);
        }
        // Keep VS Code's logs, which include the Swift extension's output, for review.
        const logsDir = path.join(scratchDir, `logs-${scenario.name}`);
        await rm(logsDir, { force: true, recursive: true });
        await cp(path.join(userDataDir, "logs"), logsDir, { recursive: true }).catch(() => {});
        await detail(`  Saved VS Code's logs to ${logsDir}.`);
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
    try {
        await capture();
    } catch (error) {
        if (error instanceof CaptureError) {
            // The message explains the problem, so a stack trace would only get in the way.
            console.error(wrapForTerminal(error.message));
            process.exit(1);
        }
        throw error;
    }
});

async function capture() {
    preventSleep();
    const options = parseOptions(process.argv.slice(2));
    const selected = selectScenarios(options.only);
    const scratchDir = path.join(getRootDirectory(), ".media-capture");
    await mkdir(scratchDir, { recursive: true });
    const logFile = path.join(scratchDir, "capture.log");
    await rm(logFile, { force: true });
    const detail = async (message: string) => {
        await appendFile(logFile, `[${new Date().toISOString()}] ${message}\n`);
    };
    const log = async (message: string) => {
        console.log(message);
        await detail(message);
    };
    const started = Date.now();

    for (const warning of await checkPrerequisites(selected)) {
        await log(`Warning: ${warning}`);
    }

    const captures: Capture[] = [];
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
            detail,
            debuggerChecks: new Map(),
        };
        // checkPrerequisites made sure that the folder is empty or missing. Only remove it at the
        // end if this run made it. mkdir returns undefined if the folder was already there.
        const madeSourceDir = (await mkdir(SOURCE_DIR, { recursive: true })) !== undefined;
        // An interrupted run skips the finally block below, so clean up here instead. Otherwise
        // the next run would refuse to start until the projects left in SOURCE_DIR are removed.
        const interrupted = (signal: NodeJS.Signals) => {
            console.error(`\nStopped by ${signal}. Removing the projects made in ${SOURCE_DIR}.`);
            removeSourceFoldersSync();
            if (madeSourceDir) {
                try {
                    rmdirSync(SOURCE_DIR);
                } catch {
                    // Something else is in the folder, so leave it.
                }
            }
            rmSync(tempDir, { force: true, recursive: true });
            process.exit(130);
        };
        process.once("SIGINT", interrupted);
        process.once("SIGTERM", interrupted);
        try {
            for (const scenario of selected) {
                const capture = await captureScenario(scenario, environment);
                if (capture !== undefined) {
                    captures.push(capture);
                } else {
                    failures.push(scenario.name);
                }
            }
        } finally {
            process.off("SIGINT", interrupted);
            process.off("SIGTERM", interrupted);
            await projects.remove();
            if (madeSourceDir) {
                // Fails if anything is left in the folder, rather than removing what isn't known.
                await rmdir(SOURCE_DIR);
            }
        }
    });

    if (captures.length > 0) {
        console.log(summarize(captures, Date.now() - started));
    }
    if (failures.length > 0) {
        throw new CaptureError(`Failed to capture: ${failures.join(", ")}. See ${logFile}.`);
    }
    console.log(
        "\nReview the changes with git status, and the frames saved from each recording in " +
            ".media-capture."
    );
}

/** Returns a table of what the run saved, with how big each file is and how long it took. */
function summarize(captures: Capture[], milliseconds: number): string {
    const count = captures.length === 1 ? "1 file" : `${captures.length} files`;
    const width = Math.max(...captures.map(capture => capture.file.length));
    const rows = captures.map(({ file, bytes, seconds }) => {
        const size = formatSize(bytes).padStart(7);
        return `  ${file.padEnd(width)}  ${size}  ${formatDuration(seconds * 1000).padStart(7)}`;
    });
    return [`\nCaptured ${count} in ${formatDuration(milliseconds)}:`, ...rows].join("\n");
}

function formatSize(bytes: number): string {
    return bytes < 1024 * 1024
        ? `${Math.round(bytes / 1024)} KB`
        : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDuration(milliseconds: number): string {
    const seconds = Math.round(milliseconds / 1000);
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
