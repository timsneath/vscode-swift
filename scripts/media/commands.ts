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
// Finds and runs the external commands that a capture run uses.
import { ExecFileOptions, execFile } from "child_process";
import { constants } from "fs";
import { access, stat } from "fs/promises";
import * as path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

/** Runs a command without showing its output, and returns what it printed to stdout. */
export async function runForOutput(
    command: string,
    args: string[],
    options: ExecFileOptions = {}
): Promise<string> {
    const { stdout } = await execFileAsync(command, args, { ...options, encoding: "utf8" });
    return stdout;
}

/**
 * Runs a command without showing its output, and returns everything it printed to stdout and
 * stderr, whether it succeeds or fails. Use it for commands whose output says whether they
 * worked, rather than their exit code.
 */
export async function runForAllOutput(
    command: string,
    args: string[],
    options: ExecFileOptions = {}
): Promise<string> {
    try {
        const { stdout, stderr } = await execFileAsync(command, args, {
            ...options,
            encoding: "utf8",
        });
        return stdout + stderr;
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
        return stdout + stderr || message;
    }
}

/** Returns the path of the executable with the given name on PATH, or undefined if there's none. */
export async function findExecutable(name: string): Promise<string | undefined> {
    for (const directory of (process.env["PATH"] ?? "").split(path.delimiter)) {
        const candidate = path.join(directory, name);
        if (directory !== "" && (await isExecutable(candidate))) {
            return candidate;
        }
    }
    return undefined;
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
