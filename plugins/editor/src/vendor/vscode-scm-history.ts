/*---------------------------------------------------------------------------------------------
 *  Vendored from microsoft/vscode, MIT License (license text: LICENSE-vscode.txt beside this file).
 *  Source:  src/vs/workbench/contrib/scm/browser/scmHistory.ts
 *  Commit:  6686e279329e26fbc7e7cf03d6394a89e9e7ad21
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *
 *  Only the swimlane computation is kept (toISCMHistoryItemViewModelArray, compareHistoryItemRefs,
 *  getHistoryItemIndex). Every change from upstream is marked "// vendor:" so a later re-vendor diffs
 *  cleanly: VS Code's imports are replaced by local equivalents, and the SVG rendering, the hover and
 *  the incoming/outgoing synthetic rows are dropped.
 *--------------------------------------------------------------------------------------------*/

// vendor: local stand-ins for the VS Code types and helpers the computation imports.
export type ColorIdentifier = string;

// vendor: optional members also accept undefined, because this project compiles with exactOptionalPropertyTypes; the
// interfaces are type aliases because the architecture gate rejects an interface with no implementing class.
export type ISCMHistoryItemRef = {
	readonly id: string;
	readonly name?: string | undefined;
	readonly revision?: string | undefined;
	readonly color?: ColorIdentifier | undefined;
}

export type ISCMHistoryItem = {
	readonly id: string;
	readonly parentIds: string[];
	readonly subject: string;
	readonly message: string;
	readonly displayId?: string | undefined;
	readonly author?: string | undefined;
	readonly references?: ISCMHistoryItemRef[] | undefined;
}

export type ISCMHistoryItemGraphNode = {
	readonly id: string;
	readonly color: ColorIdentifier;
}

export type ISCMHistoryItemViewModel = {
	readonly historyItem: ISCMHistoryItem;
	// vendor: the 'incoming-changes' and 'outgoing-changes' kinds went with the synthetic rows.
	readonly kind: 'HEAD' | 'node';
	readonly inputSwimlanes: ISCMHistoryItemGraphNode[];
	readonly outputSwimlanes: ISCMHistoryItemGraphNode[];
}

// vendor: the nodes are flat { id, color } objects, so a spread copy is a deep clone.
const deepClone = <T extends object>(value: T): T => ({ ...value });

// vendor: same arithmetic as base/common/numbers rot.
const rot = (index: number, modulo: number): number => (modulo + (index % modulo)) % modulo;

// vendor: the theme color names replace the color registry (registerColor).
export const historyItemRefColor: ColorIdentifier = 'accent';
export const historyItemRemoteRefColor: ColorIdentifier = 'ansi1';
export const historyItemBaseRefColor: ColorIdentifier = 'ansi7';

/**
 * History graph color registry
 */
// vendor: five theme color names instead of the five registered hex colors.
export const colorRegistry: ColorIdentifier[] = ['ansi2', 'ansi4', 'ansi5', 'ansi6', 'ansi3'];

function getLabelColorIdentifier(historyItem: ISCMHistoryItem, colorMap: Map<string, ColorIdentifier | undefined>): ColorIdentifier | undefined {
	// vendor: the incoming/outgoing history item branches are dropped.
	for (const ref of historyItem.references ?? []) {
		const colorIdentifier = colorMap.get(ref.id);
		if (colorIdentifier !== undefined) {
			return colorIdentifier;
		}
	}

	return undefined;
}

export function toISCMHistoryItemViewModelArray(
	historyItems: ISCMHistoryItem[],
	colorMap = new Map<string, ColorIdentifier | undefined>(),
	currentHistoryItemRef?: ISCMHistoryItemRef,
	currentHistoryItemRemoteRef?: ISCMHistoryItemRef,
	currentHistoryItemBaseRef?: ISCMHistoryItemRef
	// vendor: the addIncomingChanges, addOutgoingChanges and mergeBase parameters are dropped.
): ISCMHistoryItemViewModel[] {
	let colorIndex = -1;
	const viewModels: ISCMHistoryItemViewModel[] = [];

	for (let index = 0; index < historyItems.length; index++) {
		// vendor: noUncheckedIndexedAccess; the loop bound keeps the index inside the array.
		const historyItem = historyItems[index]!;

		const kind = historyItem.id === currentHistoryItemRef?.revision ? 'HEAD' : 'node';
		const outputSwimlanesFromPreviousItem = viewModels.at(-1)?.outputSwimlanes ?? [];
		const inputSwimlanes = outputSwimlanesFromPreviousItem.map(i => deepClone(i));
		const outputSwimlanes: ISCMHistoryItemGraphNode[] = [];

		let firstParentAdded = false;

		// Add first parent to the output
		if (historyItem.parentIds.length > 0) {
			for (const node of inputSwimlanes) {
				if (node.id === historyItem.id) {
					if (!firstParentAdded) {
						outputSwimlanes.push({
							// vendor: noUncheckedIndexedAccess; the length check above makes the first parent present.
							id: historyItem.parentIds[0]!,
							color: getLabelColorIdentifier(historyItem, colorMap) ?? node.color
						});
						firstParentAdded = true;
					}

					continue;
				}

				outputSwimlanes.push(deepClone(node));
			}
		}

		// Add unprocessed parent(s) to the output
		for (let i = firstParentAdded ? 1 : 0; i < historyItem.parentIds.length; i++) {
			// Color index (label -> next color)
			let colorIdentifier: string | undefined;

			if (i === 0) {
				colorIdentifier = getLabelColorIdentifier(historyItem, colorMap);
			} else {
				const historyItemParent = historyItems
					.find(h => h.id === historyItem.parentIds[i]);
				colorIdentifier = historyItemParent ? getLabelColorIdentifier(historyItemParent, colorMap) : undefined;
			}

			if (!colorIdentifier) {
				colorIndex = rot(colorIndex + 1, colorRegistry.length);
				// vendor: noUncheckedIndexedAccess; rot keeps the index inside colorRegistry.
				colorIdentifier = colorRegistry[colorIndex]!;
			}

			outputSwimlanes.push({
				// vendor: noUncheckedIndexedAccess; the loop bound keeps the index inside parentIds.
				id: historyItem.parentIds[i]!,
				color: colorIdentifier
			});
		}

		// Add colors to references
		const references = (historyItem.references ?? [])
			.map(ref => {
				let color = colorMap.get(ref.id);
				if (colorMap.has(ref.id) && color === undefined) {
					// Find the history item in the input swimlanes
					const inputIndex = inputSwimlanes.findIndex(node => node.id === historyItem.id);

					// Circle index - use the input swimlane index if present, otherwise add it to the end
					const circleIndex = inputIndex !== -1 ? inputIndex : inputSwimlanes.length;

					// vendor: noUncheckedIndexedAccess; each index is checked against the array length in the conditions below.
					// Circle color - use the output swimlane color if present, otherwise the input swimlane color
					color = circleIndex < outputSwimlanes.length ? outputSwimlanes[circleIndex]!.color :
						circleIndex < inputSwimlanes.length ? inputSwimlanes[circleIndex]!.color : historyItemRefColor;
				}

				return { ...ref, color };
			});

		// Sort references
		references.sort((ref1, ref2) =>
			compareHistoryItemRefs(ref1, ref2, currentHistoryItemRef, currentHistoryItemRemoteRef, currentHistoryItemBaseRef));

		viewModels.push({
			historyItem: {
				...historyItem,
				references
			},
			kind,
			inputSwimlanes,
			outputSwimlanes
		} satisfies ISCMHistoryItemViewModel);
	}

	// vendor: upstream adds the incoming/outgoing changes view models here; dropped.

	return viewModels;
}

export function getHistoryItemIndex(historyItemViewModel: ISCMHistoryItemViewModel): number {
	const historyItem = historyItemViewModel.historyItem;
	const inputSwimlanes = historyItemViewModel.inputSwimlanes;

	// Find the history item in the input swimlanes
	const inputIndex = inputSwimlanes.findIndex(node => node.id === historyItem.id);

	// Circle index - use the input swimlane index if present, otherwise add it to the end
	return inputIndex !== -1 ? inputIndex : inputSwimlanes.length;
}

export function compareHistoryItemRefs(
	ref1: ISCMHistoryItemRef,
	ref2: ISCMHistoryItemRef,
	currentHistoryItemRef?: ISCMHistoryItemRef,
	currentHistoryItemRemoteRef?: ISCMHistoryItemRef,
	currentHistoryItemBaseRef?: ISCMHistoryItemRef
): number {
	const getHistoryItemRefOrder = (ref: ISCMHistoryItemRef) => {
		if (ref.id === currentHistoryItemRef?.id) {
			return 1;
		} else if (ref.id === currentHistoryItemRemoteRef?.id) {
			return 2;
		} else if (ref.id === currentHistoryItemBaseRef?.id) {
			return 3;
		} else if (ref.color !== undefined) {
			return 4;
		}

		return 99;
	};

	// Assign order (current > remote > base > color)
	const ref1Order = getHistoryItemRefOrder(ref1);
	const ref2Order = getHistoryItemRefOrder(ref2);

	return ref1Order - ref2Order;
}
