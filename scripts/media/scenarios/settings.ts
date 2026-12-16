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
import { captureRecording } from "../capture";
import { Scenario } from "./scenario";

/**
 * Opening Settings, filtering them to the Swift extension's with @ext:swiftlang.swift-vscode, as
 * the walkthrough suggests, and scrolling through them.
 */
export const settings: Scenario = {
    name: "settings",
    asset: "assets/walkthrough/images/settings.gif",
    async run({ page, workbench, output }) {
        await workbench.parkPointer();

        await captureRecording(page, output, async () => {
            await page.waitForTimeout(1000);
            await workbench.runCommand("Preferences: Open Settings (UI)", "open settings ui");
            await page
                .locator(".settings-editor .settings-header .search-container")
                .waitFor({ state: "visible" });
            await page.waitForTimeout(600);
            // Settings can open in a tab or in a floating window, depending on
            // workbench.editor.useModal. Either way, its search box has keyboard focus.
            await workbench.type("@ext:swiftlang.swift-vscode");
            await page
                .locator(".settings-tree-container .setting-item-title")
                .first()
                .waitFor({ state: "visible" });
            await page.waitForTimeout(1500);
            await workbench.scroll(page.locator(".settings-tree-container"), 1500, 15);
            await page.waitForTimeout(1500);
        });
    },
};
