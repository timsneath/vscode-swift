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
import { readFile, writeFile } from "fs/promises";
import * as path from "path";

import { captureRecording } from "../capture";
import { SWIFT_TIMEOUT } from "../workbench";
import { Scenario } from "./scenario";

/** The source file that the scenario changes, so that SourceKit-LSP has a type to show. */
const SOURCE_FILE = "Sources/hello_world/hello_world.swift";

/**
 * Turning off inlay hints for Swift by adding a [swift] section to the user settings.json, and
 * watching the hint for an inferred type disappear. The capture's own settings go in the
 * workspace settings, so the user settings file starts empty, as most people's would.
 */
export const disableInlayHints: Scenario = {
    name: "disableInlayHints",
    asset: "assets/walkthrough/images/disableInlayHints.gif",
    project: "hello-world",
    settingsInWorkspace: true,
    sidebarWidth: 379,
    settings: {
        // Type settings.json exactly as written, without VS Code adding brackets, quotes,
        // indentation or suggestions as the text is typed.
        "[jsonc]": {
            "editor.autoClosingBrackets": "never",
            "editor.autoClosingQuotes": "never",
            "editor.autoIndent": "none",
            "editor.formatOnType": false,
            "editor.quickSuggestions": { other: false, comments: false, strings: false },
            "editor.suggestOnTriggerCharacters": false,
        },
    },
    async run({ page, workbench, output, workspace }) {
        if (workspace === undefined) {
            throw new Error("disableInlayHints needs a project.");
        }
        // hello-world is shared with other scenarios, so put the source file back afterwards.
        const file = path.join(workspace, SOURCE_FILE);
        const original = await readFile(file, "utf8");
        const withInferredType = original.replace(
            'print("Hello, world!")',
            'let message = "Hello, world!"\n        print(message)'
        );
        if (withInferredType === original) {
            throw new Error(`${SOURCE_FILE} doesn't print "Hello, world!" as expected.`);
        }
        await writeFile(file, withInferredType);
        try {
            await workbench.openFile(SOURCE_FILE);
            // SourceKit-LSP shows the inferred type of message as an inlay hint.
            const hint = page.locator(".view-line", { hasText: ": String" }).first();
            await hint.waitFor({ state: "visible", timeout: SWIFT_TIMEOUT });
            await workbench.waitForIdle();
            await workbench.clearNotifications();
            await workbench.parkPointer();

            await captureRecording(page, output, async () => {
                await page.waitForTimeout(1500);
                await workbench.runCommand(
                    "Preferences: Open User Settings (JSON)",
                    "open user settings json"
                );
                // settings.json opens in a tab or in a floating window, depending on
                // workbench.editor.useModal.
                await page
                    .locator(".tabs-container .tab.active, .modal-editor-title", {
                        hasText: "settings.json",
                    })
                    .first()
                    .waitFor({ state: "visible" });
                await page.waitForTimeout(800);
                // The file is an empty object, with the cursor before its opening brace, so type
                // the setting after the brace.
                await page.keyboard.press("End");
                await workbench.type(
                    '\n    "[swift]": {\n        "editor.inlayHints.enabled": "off"\n    }'
                );
                await page.waitForTimeout(800);
                await workbench.save();
                await page.waitForTimeout(800);
                // Back to the Swift file, which is under the floating window, or in the tab
                // beside settings.json.
                await workbench.closeEditor();
                await hint.waitFor({ state: "hidden" });
                await workbench.parkPointer();
                await page.waitForTimeout(2500);
            });
        } finally {
            await writeFile(file, original);
        }
    },
};
