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
import { createNewProject } from "./createNewProject";
import { debugExecutable } from "./debugExecutable";
import { previewDocumentation } from "./previewDocumentation";
import { projectPanel } from "./projectPanel";
import { runExecutable } from "./runExecutable";
import { runTests } from "./runTests";
import { Scenario } from "./scenario";

// Vapor's tests take the longest to prepare and run, so they come last.
export const scenarios: Scenario[] = [
    createNewProject,
    runExecutable,
    debugExecutable,
    previewDocumentation,
    projectPanel,
    runTests,
];
