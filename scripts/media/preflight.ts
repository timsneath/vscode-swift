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
// Checks that a capture run has what it needs before it starts, so that a missing tool or a
// folder left behind by an earlier run fails in seconds with an explanation, rather than partway
// through a recording.
import { execFile } from "child_process";
import { constants } from "fs";
import { access, readFile, readdir, realpath, stat } from "fs/promises";
import * as path from "path";
import { promisify } from "util";

import { CaptureError } from "./errors";
import { SOURCE_DIR } from "./projects";
import { Scenario } from "./scenarios/scenario";

const run = promisify(execFile);

/** How long the debugger can take to run a program before the check gives up. */
const DEBUGGER_CHECK_TIMEOUT = 60_000;

/** Returns the path of the executable with the given name on PATH, or undefined if there's none. */
export async function findExecutable(name: string): Promise<string | undefined> {
    const extensions =
        process.platform === "win32" ? (process.env["PATHEXT"] ?? ".EXE").split(";") : [""];
    for (const directory of (process.env["PATH"] ?? "").split(path.delimiter)) {
        if (directory === "") {
            continue;
        }
        for (const extension of extensions) {
            const candidate = path.join(directory, name + extension);
            if (await isExecutable(candidate)) {
                return candidate;
            }
        }
    }
    return undefined;
}

/**
 * Checks everything the selected scenarios need that can be checked before the run starts, and
 * fails with every problem found, so that they can all be fixed at once. Returns warnings about
 * things that might cause problems but don't always.
 */
export async function checkPrerequisites(scenarios: Scenario[]): Promise<string[]> {
    const problems = [
        ...(await findMissingTools(scenarios)),
        ...findEnvironmentProblems(),
        ...(await findSourceDirProblems()),
    ];
    if (problems.length > 0) {
        throw new CaptureError(
            "Can't start the capture:\n" + problems.map(problem => `- ${problem}`).join("\n")
        );
    }
    return await findWarnings(scenarios);
}

/** Returns a problem for each command that the selected scenarios need but isn't on PATH. */
async function findMissingTools(scenarios: Scenario[]): Promise<string[]> {
    const projects = new Set(scenarios.map(scenario => scenario.project));
    const tools: [string, string][] = [
        ["swift", "Install a Swift toolchain from https://www.swift.org/install."],
    ];
    if (projects.has("vapor") || projects.has("SlothCreator")) {
        tools.push(["git", "Install git, which clones Vapor and prepares SlothCreator."]);
    }
    if (projects.has("SlothCreator")) {
        tools.push(["unzip", "Install unzip, which unpacks the SlothCreator sample."]);
    }
    if (usesDebugger(scenarios)) {
        tools.push(["lldb", "Install LLDB, which comes with the Swift toolchain on Linux."]);
    }
    const problems: string[] = [];
    for (const [tool, fix] of tools) {
        if ((await findExecutable(tool)) === undefined) {
            problems.push(`${tool} isn't on PATH. ${fix}`);
        }
    }
    return problems;
}

/** Returns problems with the process's environment, such as having no display to draw on. */
function findEnvironmentProblems(): string[] {
    const problems: string[] = [];
    if (typeof fetch !== "function") {
        problems.push(
            `Node.js ${process.version} doesn't have fetch. Use the version in .nvmrc, with nvm use.`
        );
    }
    if (
        process.platform === "linux" &&
        !process.env["DISPLAY"] &&
        !process.env["WAYLAND_DISPLAY"]
    ) {
        problems.push(
            "There's no display, because neither DISPLAY nor WAYLAND_DISPLAY is set. Run the " +
                "capture from a terminal in a desktop session, not over SSH."
        );
    }
    return problems;
}

/** Returns a problem if SOURCE_DIR has anything in it, such as an interrupted run's projects. */
async function findSourceDirProblems(): Promise<string[]> {
    const leftovers = await readdir(SOURCE_DIR).catch(() => [] as string[]);
    if (leftovers.length === 0) {
        return [];
    }
    const shown = leftovers.slice(0, 5).join(", ") + (leftovers.length > 5 ? ", ..." : "");
    return [
        `${SOURCE_DIR} isn't empty (${shown}). Captures make their projects there, and the ` +
            "folder picker in createNewProject shows it, so it must be empty or missing. " +
            "Move anything you want to keep, and remove anything an interrupted capture " +
            "run left behind.",
    ];
}

/** Returns warnings about things that can spoil a capture, but don't always. */
async function findWarnings(scenarios: Scenario[]): Promise<string[]> {
    const warnings: string[] = [];
    if (await isSwiftManagedBySwiftly()) {
        warnings.push(
            "This toolchain is managed by swiftly. When a test fails, swiftly prints its own " +
                "RunProgramError, which appears in the recording, so use a toolchain that isn't " +
                "managed by swiftly for captures you intend to publish."
        );
    }
    if (usesDebugger(scenarios) && (await hasSmeWithoutSve())) {
        warnings.push(
            "This CPU has SME but not SVE, which is how Apple's M4 and later chips appear in a " +
                "Linux VM. Some versions of LLDB and GDB can't launch programs on it. If the " +
                "debugger check fails, add arm64.nosme to the kernel command line."
        );
    }
    return warnings;
}

function usesDebugger(scenarios: Scenario[]): boolean {
    return scenarios.some(scenario => scenario.debuggedProduct !== undefined);
}

/**
 * Checks that LLDB can launch the given program and run it to the end, which recordings that use
 * the debugger rely on. When it can't, VS Code only shows a dialog partway through the recording.
 */
export async function checkDebugger(packageFolder: string, product: string): Promise<void> {
    const { stdout: binPath } = await run("swift", [
        "build",
        "--show-bin-path",
        "--package-path",
        packageFolder,
    ]);
    const program = path.join(binPath.trim(), product);
    let output: string;
    try {
        const result = await run("lldb", ["--batch", "-o", "run", program], {
            timeout: DEBUGGER_CHECK_TIMEOUT,
        });
        output = result.stdout + result.stderr;
    } catch (error) {
        const {
            stdout = "",
            stderr = "",
            message,
        } = error as {
            stdout?: string;
            stderr?: string;
            message: string;
        };
        output = stdout + stderr || message;
    }
    if (/exited with status = 0\b/.test(output)) {
        return;
    }
    const hint = (await hasSmeWithoutSve())
        ? " This CPU has SME but not SVE, which LLDB can't handle in some versions. Add " +
          "arm64.nosme to the kernel command line, or try a newer toolchain."
        : "";
    throw new Error(
        `LLDB couldn't run ${program}, so recordings that use the debugger would fail.${hint}\n` +
            `To reproduce it, run: lldb --batch -o run ${program}\n` +
            output.trim().split("\n").slice(-10).join("\n")
    );
}

/**
 * Returns whether the swift command on PATH is one of swiftly's proxies. swiftly keeps them in a
 * folder called swiftly (~/.swiftly/bin on macOS, ~/.local/share/swiftly/bin on Linux), and
 * they're links to the swiftly executable itself.
 */
async function isSwiftManagedBySwiftly(): Promise<boolean> {
    const swift = await findExecutable("swift");
    if (swift === undefined) {
        return false;
    }
    const resolved = await realpath(swift).catch(() => swift);
    return path.basename(resolved) === "swiftly" || swift.split(path.sep).includes("swiftly");
}

/** Returns whether the CPU has SME but not SVE, which some debuggers can't handle on Linux. */
async function hasSmeWithoutSve(): Promise<boolean> {
    if (process.platform !== "linux" || process.arch !== "arm64") {
        return false;
    }
    const cpuinfo = await readFile("/proc/cpuinfo", "utf8").catch(() => "");
    const features = new Set(/^Features\s*:(.*)$/m.exec(cpuinfo)?.[1].trim().split(/\s+/));
    return features.has("sme") && !features.has("sve");
}

/** Returns whether the path is a file that can be run, rather than a folder or a missing file. */
async function isExecutable(file: string): Promise<boolean> {
    try {
        await access(file, constants.X_OK);
        return (await stat(file)).isFile();
    } catch {
        return false;
    }
}
