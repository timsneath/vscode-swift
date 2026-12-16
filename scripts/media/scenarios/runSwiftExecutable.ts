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
import { captureScreenshot } from "../capture";
import { SWIFT_TIMEOUT } from "../workbench";
import { Scenario } from "./scenario";

/**
 * The menu of the Run and Debug button in the editor's title bar, with Run Swift executable
 * highlighted. The extension adds Run Swift executable and Debug Swift executable to the
 * button, which shows one of them, and lists both in its menu.
 */
export const runSwiftExecutable: Scenario = {
    name: "runSwiftExecutable",
    asset: "assets/walkthrough/images/runSwiftExecutable.png",
    project: "hello-world",
    deviceScaleFactor: 2,
    settings: {
        // On macOS, VS Code shows the menu as a native menu by default, which macOS draws
        // outside the window, where it can't be clicked or captured. This draws it in the window.
        "window.menuStyle": "custom",
    },
    async run({ page, workbench, output }) {
        await workbench.openFile("Sources/hello_world/hello_world.swift");
        await workbench.waitForIdle();
        await workbench.clearNotifications();
        // The button shows Run Swift executable or Debug Swift executable, with a chevron
        // beside it that opens the menu.
        const button = page
            .locator(".editor-actions .action-item", {
                has: page.locator(
                    '.action-label[aria-label^="Debug Swift executable"], ' +
                        '.action-label[aria-label^="Run Swift executable"]'
                ),
            })
            .first();
        await button.waitFor({ state: "visible", timeout: SWIFT_TIMEOUT });
        await workbench.click(button.locator(".action-label").last());
        const menu = page.locator(".monaco-menu-container").first();
        await menu.waitFor({ state: "visible" });
        const run = menu.locator(".action-menu-item", { hasText: "Run Swift executable" }).first();
        await workbench.hover(run);
        // The menu highlights an item when the pointer moves over it, which it might not count
        // if the pointer arrived as the menu appeared, so move it a little further.
        const box = await run.boundingBox();
        if (box !== null) {
            await workbench.movePointer(box.x + box.width / 2 + 8, box.y + box.height / 2);
        }
        await page.waitForTimeout(400);
        await captureScreenshot(page, output, { around: [button, menu], padding: 12 });
        await page.keyboard.press("Escape");
    },
};
