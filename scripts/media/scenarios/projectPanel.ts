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
import { Scenario } from "./scenario";

/**
 * The Swift Project view for Vapor, with its dependencies and their versions expanded. Vapor has
 * enough dependencies to fill the view, so its targets aren't expanded too.
 */
export const projectPanel: Scenario = {
    name: "projectPanel",
    asset: "assets/readme/projectPanel.png",
    project: "vapor",
    sidebarWidth: 340,
    async run({ page, workbench, output }) {
        await workbench.openFile("Sources/Vapor/Application.swift");
        await workbench.collapseView("vapor");
        await workbench.collapseView("Outline");
        await workbench.collapseView("Timeline");
        await workbench.expandView("Swift Project");
        await workbench.expandTreeItem("Dependencies", "Swift Project");
        // Dependencies are labeled "Package <identity>" for screen readers.
        await workbench
            .treeItem("Package swift-nio", "Swift Project")
            .first()
            .waitFor({ state: "visible" });
        await workbench.waitForIdle();
        await workbench.hidePanel();
        await workbench.clearNotifications();
        await workbench.focusEditor();
        await captureScreenshot(page, output);
    },
};
