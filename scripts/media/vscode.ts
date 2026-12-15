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
import {
    downloadAndUnzipVSCode,
    resolveCliPathFromVSCodeExecutablePath,
} from "@vscode/test-electron";
import { mkdir, readdir, writeFile } from "fs/promises";
import * as path from "path";
import { ElectronApplication, Page, _electron as electron } from "playwright-core";

import { exec } from "../lib/utilities";
import { CaptureError } from "./errors";
import { pointerScript } from "./pointer";

/**
 * The version of VS Code used for captures. The selectors in workbench.ts are only known to work
 * with this version, so update them together. Override it with the VSCODE_VERSION environment
 * variable, or use an existing installation with VSCODE_EXECUTABLE_PATH.
 */
const DEFAULT_VSCODE_VERSION = "1.151.0";

/**
 * The size of the VS Code window contents in CSS pixels. This matches the recordings that the
 * captures replace, which were made in a window this size with VS Code's default settings.
 */
export const WINDOW_SIZE = { width: 960, height: 635 };

/**
 * User settings that give every capture the same appearance. Apart from turning off things that
 * would distract from the Swift extension, these keep VS Code's defaults, like the originals.
 */
const SETTINGS = {
    // Dark+ rather than the default theme, whose near-black background looks stark in
    // recordings. It's built in, and its syntax colors are the same as the default's.
    "workbench.colorTheme": "Dark+",
    // Dark+ makes the status bar a strong purple until a folder is opened. Use the title bar's
    // gray instead, which is quieter.
    "workbench.colorCustomizations": { "statusBar.noFolderBackground": "#3C3C3C" },
    "workbench.startupEditor": "none",
    "workbench.enableExperiments": false,
    "workbench.welcomePage.walkthroughs.openOnInstall": false,
    "workbench.secondarySideBar.defaultVisibility": "hidden",
    "chat.disableAIFeatures": true,
    // The default on macOS, set explicitly so that captures look the same on every platform.
    "editor.fontSize": 12,
    // Render terminals with the DOM instead of a canvas, so scenarios can wait for their output.
    "terminal.integrated.gpuAcceleration": "off",
    // Show dialogs in the workbench, where scenarios can click their buttons, not natively.
    "window.dialogStyle": "custom",
    "files.simpleDialog.enable": true,
    "window.restoreWindows": "none",
    "security.workspace.trust.enabled": false,
    "telemetry.telemetryLevel": "off",
    "update.mode": "none",
    "extensions.autoCheckUpdates": false,
    "extensions.autoUpdate": false,
};

const LAUNCH_ARGS = [
    "--disable-updates",
    "--disable-workspace-trust",
    "--disable-telemetry",
    "--skip-welcome",
    "--skip-release-notes",
    // Use the environment that the capture script runs in, rather than letting VS Code load the
    // user's login shell environment. On macOS that can reorder PATH so that the extension finds
    // a different Swift toolchain from the one the script used to build the sample packages.
    "--force-disable-user-env",
];

/** Returns the path of the VS Code executable to capture with, downloading it if needed. */
export async function resolveVSCodeExecutable(): Promise<string> {
    const override = process.env["VSCODE_EXECUTABLE_PATH"];
    if (override) {
        return override;
    }
    return await downloadAndUnzipVSCode(process.env["VSCODE_VERSION"] ?? DEFAULT_VSCODE_VERSION);
}

/**
 * Returns the environment for VS Code and its CLI. Variables that VS Code sets in its integrated
 * terminal are removed, because they would hand the launch over to the VS Code that's already
 * running instead of starting a separate one.
 */
function captureEnvironment(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) {
        if (value !== undefined && !name.startsWith("VSCODE_") && name !== "ELECTRON_RUN_AS_NODE") {
            env[name] = value;
        }
    }
    return env;
}

/** Returns whether an extension with the given identifier is installed in the extensions folder. */
export async function isExtensionInstalled(
    extensionsDir: string,
    identifier: string
): Promise<boolean> {
    const entries = await readdir(extensionsDir).catch(() => [] as string[]);
    return entries.some(entry => entry.toLowerCase().startsWith(`${identifier.toLowerCase()}-`));
}

/** Installs extensions, by identifier or VSIX path, into the given extensions folder. */
export async function installExtensions(
    executable: string,
    extensionsDir: string,
    extensions: string[]
): Promise<void> {
    const cli = resolveCliPathFromVSCodeExecutablePath(executable);
    const args = ["--extensions-dir", extensionsDir];
    for (const extension of extensions) {
        args.push("--install-extension", extension);
    }
    await exec(cli, [...args, "--force"], { env: captureEnvironment() });
}

export interface LaunchOptions {
    executable: string;
    extensionsDir: string;
    userDataDir: string;
    /** The folder to open, or undefined to start with an empty window. */
    workspace?: string;
    /** Settings to add to, or override, the ones every capture uses. */
    settings?: Record<string, unknown>;
    /** Receives VS Code's console output, so that launch failures can be diagnosed. */
    log: (message: string) => void;
}

/**
 * Fails unless the display that VS Code's window is on has room for the window at the capture
 * size, including its title bar and frame. Otherwise the window manager shrinks the window, and
 * every capture fails. Electron measures the display in the same units as the window's size,
 * after any display scaling, and leaves out the parts that panels and docks use.
 */
async function checkDisplayFits(app: ElectronApplication): Promise<void> {
    const { workArea, scaleFactor, needed } = await app.evaluate(
        ({ BrowserWindow, screen }, size) => {
            const window = BrowserWindow.getAllWindows()[0];
            const display = screen.getDisplayMatching(window.getBounds());
            const [outerWidth, outerHeight] = window.getSize();
            const [contentWidth, contentHeight] = window.getContentSize();
            return {
                workArea: display.workArea,
                scaleFactor: display.scaleFactor,
                needed: {
                    width: size.width + outerWidth - contentWidth,
                    height: size.height + outerHeight - contentHeight,
                },
            };
        },
        WINDOW_SIZE
    );
    if (needed.width > workArea.width || needed.height > workArea.height) {
        const scale = scaleFactor !== 1 ? ` at ${Math.round(scaleFactor * 100)}% scaling` : "";
        throw new CaptureError(
            `The display has room for a ${workArea.width}×${workArea.height} window${scale}, ` +
                `but the capture window needs ${needed.width}×${needed.height}, including its ` +
                "title bar and frame. Use a higher resolution or less display scaling, or give " +
                "the VM's window more room."
        );
    }
}

/** How many times to set the window's size if something, such as the window manager, changes it. */
const RESIZE_ATTEMPTS = 3;

export interface CaptureWindow {
    app: ElectronApplication;
    page: Page;
    /** Fails unless the window is still the capture size. */
    checkSize(): Promise<void>;
}

/** Launches VS Code with a fresh profile and returns its main window at the capture size. */
export async function launchVSCode(options: LaunchOptions): Promise<CaptureWindow> {
    const userSettingsDir = path.join(options.userDataDir, "User");
    await mkdir(userSettingsDir, { recursive: true });
    await writeFile(
        path.join(userSettingsDir, "settings.json"),
        JSON.stringify({ ...SETTINGS, ...options.settings }, undefined, 4)
    );

    const app = await electron.launch({
        executablePath: options.executable,
        args: [
            ...(options.workspace !== undefined ? [options.workspace] : []),
            "--user-data-dir",
            options.userDataDir,
            "--extensions-dir",
            options.extensionsDir,
            ...LAUNCH_ARGS,
        ],
        env: captureEnvironment(),
        timeout: 60_000,
    });
    const child = app.process();
    const forward = (stream: string) => (data: Buffer) => {
        for (const line of data.toString("utf8").split("\n")) {
            if (line.trim() !== "") {
                options.log(`  [vscode ${stream}] ${line}`);
            }
        }
    };
    child.stdout?.on("data", forward("stdout"));
    child.stderr?.on("data", forward("stderr"));
    child.once("exit", (code, signal) =>
        options.log(`  [vscode] Exited with code ${code} and signal ${signal}.`)
    );

    try {
        // Draw a mouse pointer in every window, including after VS Code reloads one to open a
        // folder, because recordings of the page don't include the system's pointer.
        await app.context().addInitScript({ content: pointerScript() });
        const page = await app.firstWindow();
        await page.waitForSelector(".monaco-workbench", { timeout: 60_000 });
        await page.evaluate(pointerScript());
        // A zoom level changes the size of the page's CSS pixels by 1.2 for each level.
        const zoom = 1.2 ** Number(options.settings?.["window.zoomLevel"] ?? 0);
        const isCaptureSize =
            `Math.abs(window.innerWidth * ${zoom} - ${WINDOW_SIZE.width}) < 1 && ` +
            `Math.abs(window.innerHeight * ${zoom} - ${WINDOW_SIZE.height}) < 1`;
        const checkSize = async () => {
            if (!(await page.evaluate(isCaptureSize))) {
                const size = await page.evaluate(
                    `[window.innerWidth, window.innerHeight].map(n => Math.round(n * ${zoom}))`
                );
                throw new Error(
                    `The window is ${String(size).replace(",", "×")}, not ` +
                        `${WINDOW_SIZE.width}×${WINDOW_SIZE.height}. Something, such as the ` +
                        "window manager, maximized or resized it."
                );
            }
        };
        await checkDisplayFits(app);
        for (let attempt = 1; ; attempt++) {
            await app.evaluate(({ BrowserWindow }, size) => {
                const window = BrowserWindow.getAllWindows()[0];
                window.unmaximize();
                window.setContentSize(size.width, size.height);
                window.center();
            }, WINDOW_SIZE);
            // Let the window take its new size and apply the user's theme before anything is
            // captured. Until then, VS Code briefly shows its default theme at the previous
            // size. Some window managers maximize a new window shortly after it appears, which
            // undoes the resize, so check that the size has held before going on.
            await page
                .waitForFunction(isCaptureSize, undefined, { timeout: 10_000 })
                .catch(() => {});
            await page.waitForTimeout(1500);
            try {
                await checkSize();
                break;
            } catch (error) {
                if (attempt === RESIZE_ATTEMPTS) {
                    throw error;
                }
            }
        }
        return { app, page, checkSize };
    } catch (error) {
        await app.close().catch(() => {});
        throw error;
    }
}
