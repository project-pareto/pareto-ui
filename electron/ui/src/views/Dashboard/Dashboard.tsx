import './Dashboard.css';
import {useEffect, useState, type ChangeEvent} from 'react';   
import {  } from "react-router-dom";
import { Alert, Box, Button, Grid, IconButton } from '@mui/material'
import OptimizationProgress from '../../components/OptimizationProgress/OptimizationProgress';
import ScenarioCompletion from '../../components/ScenarioCompletion/ScenarioCompletion';
import EditIcon from '@mui/icons-material/Edit';
import ProcessToolbar from '../../components/ProcessToolbar/ProcessToolbar'
import Bottombar from '../../components/Bottombar/Bottombar'; 
import DataInput from '../DataInput/DataInput'
import Optimization from '../Optimization/Optimization'
import ModelResults from '../ModelResults/ModelResults'
import Sidebar from '../../components/Sidebar/Sidebar'
import { DashboardAIOverlay, DashboardPendingAIBanner } from '../../components/AISidePanel/DashboardAIOverlay';
import PopupModal from '../../components/PopupModal/PopupModal'
import { useApp } from '../../AppContext';
import { MapProvider } from '../../context/MapContext';
import { useScenario } from "../../context/ScenarioContext";
import { useDashboardAIHistory } from '../../hooks/useDashboardAIHistory';


export default function Dashboard() {
  const { 
    scenarios, scenarioData: scenario, navigateToScenarioList: navigateHome, handleScenarioUpdate: updateScenario,
    handleEditScenarioName, section, category, handleSetSection,
    handleSetCategory, appState, backgroundTasks, syncScenarioData, acceptSavedScenario, runScenarioSave,
    copyAndRunOptimization, handleUpdateExcel, isSaving, saveError, inputFocus, focusInputIssue,
    startOptimization: handleRunModel, optimizationStart, isStartingOptimization, retryOptimizationStart, dismissOptimizationStart,
    undoHistory = [],
    redoHistory = [],
    canRevertSaved = false,
    canRedoSaved = false,
    getLatestUndoEntry,
    revertLastSavedChange,
    redoLastRevertedChange,
    discardDraftEdits,
    markNextSaveMeta,
    clearTransientSaveError,
    setHasUnsavedChanges,
  } = useScenario();
  // console.log(scenario)
  
  const [ name, setName ] = useState<string>('')
  const [ openEditName, setOpenEditName ] = useState<boolean>(false)
  const [ inputDataEdited, setInputDataEdited ] = useState<boolean>(false)
  const [ hasPendingCompletionEdits, setHasPendingCompletionEdits ] = useState<boolean>(false)
  const [ revalidateSignal, setRevalidateSignal ] = useState<number>(0)

  const enabledStatusList = ['Optimized','Draft','failure', 'Not Optimized', 'Infeasible']
  const disableOptimize = isStartingOptimization || backgroundTasks.length > 0 || !enabledStatusList.includes(scenario?.results?.status);
  const showSidebar = section === 0 || (section === 2 && !optimizationStart && scenario?.results?.status?.includes('Optimized'));

  const confirmDiscardCompletionEdits = () => {
    if (!hasPendingCompletionEdits) return true;
    if (!window.confirm('You have unsaved inline edits. Discard them and leave?')) return false;
    setHasPendingCompletionEdits(false);
    return true;
  };

  const {
    showAIPanel,
    activeAIPanelWidth,
    isAIRunningForScenario,
    aiDiff,
    previewScenario,
    isApplyingAI,
    mapEditDisabled,
    toolbarProps,
    dataInputAIProps,
    pendingBannerProps,
    overlayProps,
    handleRevertManualEdits,
  } = useDashboardAIHistory({
    scenario,
    section,
    category,
    backgroundTasks,
    isSaving,
    isStartingOptimization,
    inputDataEdited,
    hasPendingCompletionEdits,
    confirmDiscardCompletionEdits,
    setInputDataEdited,
    handleSetSection,
    handleSetCategory,
    handleUpdateExcel,
    updateScenario,
    syncScenarioData,
    undoHistory,
    redoHistory,
    canRevertSaved,
    canRedoSaved,
    getLatestUndoEntry,
    revertLastSavedChange,
    redoLastRevertedChange,
    discardDraftEdits,
    markNextSaveMeta,
    clearTransientSaveError,
    onTriggerRevalidate: () => {
      handleSetSection(0);
      handleSetCategory('Complete Scenario Inputs');
      setRevalidateSignal(prev => prev + 1);
    },
  });

  const handleOpenEditName = () => setOpenEditName(true);
  const handleCloseEditName = () => setOpenEditName(false);
  const { port } = useApp();

  /*
    TODO: make api call to fetch scenario by ID here.
  */

  useEffect(() => {
    setRevalidateSignal(0);
    setHasPendingCompletionEdits(false);
  }, [scenario?.id]);

  useEffect(() => {
    setHasUnsavedChanges?.(inputDataEdited || hasPendingCompletionEdits);
  }, [inputDataEdited, hasPendingCompletionEdits, setHasUnsavedChanges]);

  useEffect(() => {
    return () => {
      setHasUnsavedChanges?.(false);
    };
  }, [setHasUnsavedChanges]);

  useEffect(()=>{
    try {
      if(!scenario) {
        navigateHome()
      } else {
        setName(scenario.name)
      }
    }
    catch (e){
      console.error('unable to set scenario name: ',e)
    }
  }, [scenario, navigateHome]);

  useEffect(() => {
    setInputDataEdited(false);
  }, [scenario?.id, scenario?.input_revision]);

   const styles = {
    shiftTextLeft: {
      paddingLeft: '0px'
    },
    shiftTextRight: {
      paddingLeft: '240px',
      pb: 7
      // paddingTop: '184px'
    },
    titleDivider: {
      m:2, 
      marginTop:2
    },
   }

  const handleEditName = (event: ChangeEvent<HTMLInputElement>) => {
   setName(event.target.value)
  }

   const handleSaveName = () => {
    handleEditScenarioName(name, scenario.id, true)
    setOpenEditName(false)
  }

  const handleRequestValidation = () => {
    if (!confirmDiscardCompletionEdits()) return;
    handleSetSection(0);
    handleSetCategory('Complete Scenario Inputs');
    setRevalidateSignal(prev => prev + 1);
  };
  
  return (
    <MapProvider scenario={scenario} handleUpdateScenario={updateScenario} disabled={mapEditDisabled}>
      <ProcessToolbar 
        hasOptimizationStart={!!optimizationStart}
        handleSelection={(nextSection: number) => {
          if (nextSection !== section && !confirmDiscardCompletionEdits()) return;
          handleSetSection(nextSection);
        }}
        selected={section} 
        scenario={scenario}
        category={category} 
        inputDataEdited={inputDataEdited}
        handleUpdateExcel={handleUpdateExcel}
        setInputDataEdited={setInputDataEdited}
        syncScenarioData={syncScenarioData}
        {...toolbarProps}
      >
      </ProcessToolbar>
      {showSidebar &&
        <Sidebar 
          handleSetCategory={(nextCategory: string) => {
            if (nextCategory !== category && !confirmDiscardCompletionEdits()) return;
            handleSetCategory(nextCategory);
          }}
          scenario={scenario} 
          section={section} 
          category={category} 
          inputFocus={inputFocus}
          inputDataEdited={inputDataEdited}
          handleUpdateExcel={handleUpdateExcel}
          setInputDataEdited={setInputDataEdited}
          syncScenarioData={syncScenarioData}
          onDiscardManualEdits={handleRevertManualEdits}
          aiDiff={aiDiff}
          mapEditDisabled={mapEditDisabled}
          >
        </Sidebar>
      }
      
    <Grid
      container
      spacing={1}
      sx={{
        paddingLeft: showSidebar ? '240px' : '0px',
        paddingRight: showAIPanel ? `${activeAIPanelWidth}px` : '0px',
        pb: 9,
        transition: 'padding-right 180ms ease',
      }}
    >
      <Grid item xs={4} ></Grid>
      <PopupModal
        input
        open={openEditName}
        handleClose={handleCloseEditName}
        text={name}
        textLabel='Config Name'
        handleEditText={handleEditName}
        handleSave={handleSaveName}
        buttonText='Save'
        buttonColor='primary'
        buttonVariant='contained'
        width={400}
      />
      <Grid item xs={4}>
      <div>
        <b id='scenarioTitle' >
        {(scenario && section===0) && 
        <p>{scenario.name}
        <IconButton
          onClick={handleOpenEditName}
          style={{fontSize:"15px", zIndex:'0'}}
          disabled={
            !enabledStatusList.includes(scenario.results?.status) ||
            inputDataEdited ||
            hasPendingCompletionEdits ||
            aiDiff.hasStagedChanges ||
            isSaving ||
            isApplyingAI ||
            isAIRunningForScenario
          }
        >
          <EditIcon fontSize='inherit'/>
        </IconButton>
        </p>
        }
      </b> 
      </div>
      </Grid>
      <Grid item xs={4}>
      </Grid>
      <Grid item xs={12}>
      {saveError && <Alert severity="error" action={<Button disabled={isSaving} onClick={() => { setInputDataEdited(false); syncScenarioData(); }}>Reload saved inputs</Button>}>{saveError}</Alert>}
      {isSaving && <Alert severity="info">Saving scenario…</Alert>}
      <DashboardPendingAIBanner {...pendingBannerProps} />
      {(scenario && section === 0 && category === 'Complete Scenario Inputs') && (
        <ScenarioCompletion
          scenario={scenario}
          disabled={
            inputDataEdited ||
            aiDiff.hasStagedChanges ||
            !!saveError ||
            isStartingOptimization ||
            isApplyingAI ||
            isAIRunningForScenario ||
            backgroundTasks.some(t => String(t) === String(scenario.id))
          }
          onSelect={focusInputIssue}
          validateSignal={revalidateSignal}
          onConsumeValidateSignal={() => setRevalidateSignal(0)}
          syncScenarioData={syncScenarioData}
          onAdvance={() => handleSetSection(1)}
          onPendingInlineEditsChange={setHasPendingCompletionEdits}
        />
      )}
      {(previewScenario && section===0 && category !== 'Complete Scenario Inputs') &&
        <DataInput 
          handleUpdateExcel={handleUpdateExcel} 
          category={category} 
          scenario={previewScenario} 
          edited={inputDataEdited} 
          handleEditInput={setInputDataEdited}
          syncScenarioData={syncScenarioData}
          handleSetCategory={handleSetCategory} 
          updateScenario={updateScenario}
          {...dataInputAIProps}
        />
      }
      {(scenario && section===1) && 
        <Optimization 
          category={category} 
          scenario={scenario} 
          updateScenario={updateScenario}
          handleRunModel={handleRunModel}
          backgroundTasks={backgroundTasks} 
          disabled={disableOptimize || inputDataEdited || hasPendingCompletionEdits || aiDiff.hasStagedChanges || isAIRunningForScenario}
          saving={isSaving || isApplyingAI || !!saveError}
        />
      }
      {section === 2 && optimizationStart && (optimizationStart.error ?
        <Box sx={{m: 3}}>
          <Alert severity={optimizationStart.phase === 'uncertain' ? 'warning' : 'error'}>{optimizationStart.error}</Alert>
          {optimizationStart.phase === 'uncertain' ? <Button onClick={retryOptimizationStart}>Retry start request</Button> : <>
            <Button onClick={() => {dismissOptimizationStart(); syncScenarioData(); handleSetSection(0); handleSetCategory('Complete Scenario Inputs');}}>Review inputs &amp; settings</Button>
            {scenario?.results?.status === 'Optimized' && <Button onClick={dismissOptimizationStart}>View previous results</Button>}
          </>}
        </Box> : <OptimizationProgress status={optimizationStart.phase === 'copying' ? 'Copying scenario' : 'Submitting request'} />)}
      {(scenario && section===2 && !optimizationStart) &&
        <ModelResults 
          category={category} 
          scenario={scenario} 
          handleSetSection={handleSetSection} 
          appState={appState}
          syncScenarioData={syncScenarioData}
          scenarios={scenarios}
          updateScenario={updateScenario}
          handleSetCategory={handleSetCategory} 
          disabled={Boolean(aiDiff.hasStagedChanges || isSaving || isApplyingAI || isAIRunningForScenario || isStartingOptimization || !!saveError)}
        />
      }
      </Grid>
    </Grid>
    <Bottombar
      saving={isSaving || isApplyingAI || !!saveError || isStartingOptimization}
      hasStagedAI={Boolean(aiDiff.hasStagedChanges || isAIRunningForScenario || hasPendingCompletionEdits)}
      onRequestValidation={handleRequestValidation}
      onDiscardManualEdits={handleRevertManualEdits}
      acceptSavedScenario={acceptSavedScenario}
      runScenarioSave={runScenarioSave}
      focusInputIssue={focusInputIssue}
      handleSelection={handleSetSection} 
      handleSetCategory={handleSetCategory}
      section={section} 
      backgroundTasks={backgroundTasks} 
      scenario={scenario} 
      category={category}
      handleUpdateExcel={handleUpdateExcel}
      inputDataEdited={inputDataEdited}
      setInputDataEdited={setInputDataEdited}
      syncScenarioData={syncScenarioData}
      handleRunModel={handleRunModel}
      disableOptimize={disableOptimize}
      copyAndRunOptimization={copyAndRunOptimization}
      port={port}
      />
    <DashboardAIOverlay {...overlayProps} />
    </MapProvider>
  );

}
