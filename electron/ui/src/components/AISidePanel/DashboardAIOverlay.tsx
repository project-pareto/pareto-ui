import React from 'react';
import AISidePanel from './AISidePanel';
import AIStagedBanner from './AIStagedBanner';
import PopupModal from '../PopupModal/PopupModal';
import type { Scenario, ScenarioUndoEntry } from '../../types';
import type { OpenAIPanelOptions } from '../../context/AIPromptContext';
import type { ScenarioAIDiff } from '../../utils/aiStaging';

export interface DashboardPendingAIBannerProps {
  scenario: Scenario | null;
  section: number;
  category: string | null;
  aiDiff: ScenarioAIDiff;
  isPanelOpen: boolean;
  isAIAvailable: boolean;
  openPanel?: (options?: OpenAIPanelOptions) => void;
  onDiscard: () => void;
  onApply: () => void | Promise<void>;
  isApplyingAI: boolean;
  isAIRunning: boolean;
  isSaving: boolean;
  isBusy: boolean;
  edited: boolean;
}

/** Pending staged AI banner shown on Dashboard views without an inline data table. */
export function DashboardPendingAIBanner({
  scenario,
  section,
  category,
  aiDiff,
  isPanelOpen,
  isAIAvailable,
  openPanel,
  onDiscard,
  onApply,
  isApplyingAI,
  isAIRunning,
  isSaving,
  isBusy,
  edited,
}: DashboardPendingAIBannerProps) {
  if (!scenario || !(section === 1 || section === 2 || (section === 0 && category === 'Complete Scenario Inputs'))) {
    return null;
  }
  return (
    <AIStagedBanner
      variant="pending"
      aiDiff={aiDiff}
      showOpenPanel={!isPanelOpen && isAIAvailable}
      onOpenPanel={() => openPanel?.({ scenarioId: scenario.id })}
      onDiscard={onDiscard}
      onApply={onApply}
      isApplying={isApplyingAI}
      isAIRunning={isAIRunning}
      isSaving={isSaving}
      isBusy={isBusy}
      edited={edited}
    />
  );
}

export interface DashboardAIOverlayProps {
  scenario: Scenario | null;
  showAIPanel: boolean;
  aiDiff: ScenarioAIDiff;
  category: string | null;
  isApplyingAI: boolean;
  isSaving: boolean;
  isReverting: boolean;
  isRedoing: boolean;
  isOptimizationBusy: boolean;
  hasUnsavedTableEdits: boolean;
  onSelectTable: (tableKey: string) => void;
  onApplyStaged: () => Promise<void>;
  onDiscardStaged: () => void;
  onRevertStagedTable: (tableKey: string) => void;
  onRevertStagedSet: (setName: string) => void;
  latestUndoEntry: ScenarioUndoEntry | null;
  canRevertSaved: boolean;
  onRevertAppliedAI?: () => Promise<void>;
  pendingAITable: string | null;
  setPendingAITable: (tableKey: string | null) => void;
  onSaveBeforeSwitch: () => void;
  onDiscardBeforeSwitch: () => void;
}

/** Docked AI side panel and unsaved-table switch confirmation modal for Dashboard. */
export function DashboardAIOverlay({
  scenario,
  showAIPanel,
  aiDiff,
  category,
  isApplyingAI,
  isSaving,
  isReverting,
  isRedoing,
  isOptimizationBusy,
  hasUnsavedTableEdits,
  onSelectTable,
  onApplyStaged,
  onDiscardStaged,
  onRevertStagedTable,
  onRevertStagedSet,
  latestUndoEntry,
  canRevertSaved,
  onRevertAppliedAI,
  pendingAITable,
  setPendingAITable,
  onSaveBeforeSwitch,
  onDiscardBeforeSwitch,
}: DashboardAIOverlayProps) {
  return (
    <>
      {showAIPanel && scenario && (
        <AISidePanel
          scenario={scenario}
          aiDiff={aiDiff}
          currentCategory={category}
          isApplying={isApplyingAI}
          isSaving={isSaving}
          isRedoing={isRedoing}
          isOptimizationBusy={isOptimizationBusy}
          hasUnsavedTableEdits={hasUnsavedTableEdits}
          onSelectTable={onSelectTable}
          onApplyStaged={onApplyStaged}
          onDiscardStaged={onDiscardStaged}
          onRevertStagedTable={onRevertStagedTable}
          onRevertStagedSet={onRevertStagedSet}
          latestUndoEntry={latestUndoEntry}
          canRevertSaved={canRevertSaved}
          isReverting={isReverting}
          onRevertAppliedAI={onRevertAppliedAI}
        />
      )}
      <PopupModal
        hasTwoButtons
        open={Boolean(pendingAITable)}
        handleClose={() => setPendingAITable(null)}
        handleSave={onSaveBeforeSwitch}
        handleButtonTwoClick={onDiscardBeforeSwitch}
        text="Do you want to save changes made to this table?"
        buttonText='Save'
        buttonColor='primary'
        buttonVariant='contained'
        buttonTwoText='Discard'
        buttonTwoColor='error'
        buttonTwoVariant='outlined'
        width={400}
      />
    </>
  );
}
