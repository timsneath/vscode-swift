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

/** The order of Editor › Inlay Hints: Enabled's values, which the scenario steps through. */
const INLAY_HINT_VALUES = ["on", "onUnlessPressed", "offUnlessPressed", "off"];

/**
 * Turning off inlay hints for Swift in Settings, filtered with @lang:swift so that the change
 * only applies to Swift, and watching the hint for an inferred type disappear.
 */
export const disableInlayHints: Scenario = {
    name: "disableInlayHints",
    asset: "assets/walkthrough/images/disableInlayHints.gif",
    project: "hello-world",
    sidebarWidth: 379,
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
                await workbench.runCommand("Preferences: Open Settings (UI)", "open settings ui");
                // Settings can open in a tab or in a floating window, depending on
                // workbench.editor.useModal. Either way, its search box has keyboard focus.
                await page
                    .locator(".settings-editor .settings-header .search-container")
                    .waitFor({ state: "visible" });
                await page.waitForTimeout(600);
                await workbench.type("@lang:swift inlay hints");
                const value = page
                    .locator(".settings-tree-container .monaco-list-row", {
                        hasText: "Inlay Hints: Enabled",
                    })
                    .locator("select")
                    .first();
                await value.waitFor({ state: "visible" });
                await page.waitForTimeout(1200);
                // On macOS, the list of values is a native menu, which can't be captured, so
                // choose the value from the keyboard, which works everywhere.
                await workbench.hover(value);
                await value.focus();
                const current = INLAY_HINT_VALUES.indexOf(await value.inputValue());
                for (let step = current; step < INLAY_HINT_VALUES.length - 1; step++) {
                    await page.keyboard.press("ArrowDown");
                    await page.waitForTimeout(400);
                }
                await page.waitForFunction(
                    select => (select as HTMLSelectElement | null)?.value === "off",
                    await value.elementHandle(),
                    { timeout: 5000 }
                );
                await page.waitForTimeout(1200);
                // Back to the Swift file, which is under the floating window, or in the tab
                // beside Settings.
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
