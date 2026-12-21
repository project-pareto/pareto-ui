import React from 'react';
import {useEffect, useRef, useState} from 'react';
import Grid from '@mui/material/Grid';
import Box from '@mui/material/Box';
import CssBaseline from '@mui/material/CssBaseline';
import Paper from '@mui/material/Paper';
import Button from '@mui/material/Button';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import PopupModal from '../../components/PopupModal/PopupModal';
import AddIcon from '@mui/icons-material/Add';
import { advanceToOptimizationSetup, generateExcelFromMap, validateScenario, checkScenarioFeasibility } from '../../services/app.service';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import { useAIPrompt } from '../../context/AIPromptContext';
import ScenarioValidationDialog, { hasScenarioValidationErrors } from '../ScenarioValidationDialog/ScenarioValidationDialog';
import { buildValidationAIPrompt } from '../../utils/aiThreads';
import {ApiClientError} from '../../services/apiClient';
import {useWorkbookDownload} from '../../hooks/useWorkbookDownload';
import ErrorBar from '../ErrorBar/ErrorBar';
import type {ScenarioValidation} from '../../types';


export default function Bottombar(props) {
    const { isAvailable: isAIAvailable, isPanelOpen, isRunning: isAIRunning, openPanel, togglePanel, sendChatMessage } = useAIPrompt();
    const {
      scenario,
      backgroundTasks,
      handleUpdateExcel,
      setInputDataEdited,
      handleSelection,
      handleSetCategory,
      syncScenarioData,
      category,
      inputDataEdited,
      disableOptimize,
      section,
      handleRunModel,
      copyAndRunOptimization,
      port
    } = props;
    const { results, id, name } = scenario || {};
    const { status } = results || {};
    const {downloading, downloadError, clearDownloadError, startDownload} = useWorkbookDownload(`${port}:${id}`);
    const [ openSaveModal, setOpenSaveModal ] = useState(false)

    const [ openRerunModal, setOpenRerunModal] = useState(false)
    const [ newScenarioName, setNewScenarioName ] = useState('')
    const [ showModalError, setShowModalError ] = useState(false)
    const [ modalError, setModalError ] = useState('')
    const [ key, setKey ] =  useState(null)
    const [ hasOverride, setHasOverride ] = useState(false)
    const [ openValidationDialog, setOpenValidationDialog ] = useState(false)
    const [ validationLoading, setValidationLoading ] = useState(false)
    const [ validationAdvancing, setValidationAdvancing ] = useState(false)
    const [ validationError, setValidationError ] = useState<string | null>(null)
    const [ validationResult, setValidationResult ] = useState<ScenarioValidation | null>(null)
    const validationVersion = useRef(0);
    const validationAdvancingRef = useRef(false);
    useEffect(() => {
      validationAdvancingRef.current = false;
      setValidationResult(null); setValidationLoading(false); setValidationAdvancing(false); setValidationError(null);
      setOpenValidationDialog(false);
      return () => { validationVersion.current += 1; };
      // Clearing on scenario/revision changes keeps stale AI findings from a
      // previous revision out of the next fill request.
    }, [id, scenario?.input_revision, inputDataEdited]);
    useEffect(() => {
      if (!props.saving || validationAdvancingRef.current) return;
      validationVersion.current += 1;
      setValidationResult(null); setValidationLoading(false); setValidationAdvancing(false); setValidationError(null);
      setOpenValidationDialog(false);
    }, [props.saving]);
    const handleOpenSaveModal = () => setOpenSaveModal(true);
    const handleCloseSaveModal = () => setOpenSaveModal(false);
    const handleCloseRerunModal = () => setOpenRerunModal(false);
    const handleToggleAIPanel = () => {
      togglePanel?.({
        scenarioId: id,
      });
    };
    // "Fix/Review with AI" in the validation dialog: close the validation modal,
    // open the docked AI side window, and immediately run the AI request.
    const handleFixValidationWithAI = (result: ScenarioValidation) => {
      if (isAIRunning) return;
      setOpenValidationDialog(false);
      openPanel?.({
        scenarioId: id,
        revalidateOnApply: true,
      });
      if (id === undefined || id === null) return;
      const autoPrompt = buildValidationAIPrompt(hasScenarioValidationErrors(result), result);
      void sendChatMessage?.(id, autoPrompt, scenario?.data_input, {
        validationFindings: result,
        revalidateOnApply: true,
        baseRevision: scenario?.input_revision,
      });
    };
    const handleCloseValidationDialog = () => setOpenValidationDialog(false);


    const styles = {
        filled: {
            backgroundColor: '#01678f',
            '&:hover': {
                backgroundColor: '#01678f',
                opacity: 0.9
            },
        },
        unfilled: {
            color: '#595959'
        }
    }

    useEffect(() => {
      // check if override values are present
      try {
        let tempHasOverride = false
          for (let key of Object.keys(scenario?.override_values)) {
            if(Object.keys(scenario.override_values[key]).length>0) tempHasOverride = true
        }

        setHasOverride(tempHasOverride)
      } catch (e) {
        
      }

    },[scenario?.override_values])

    useEffect(() => {
      setNewScenarioName('')
      setShowModalError(false)
    },[scenario])
    

    const handleSaveModal = async () => {
        if (await handleUpdateExcel(scenario.id, category, scenario.data_input.df_parameters[category]) === false) return;
        handleCloseSaveModal()
        setInputDataEdited(false)
        handleSelection(key)
      }
    
      const handleDiscardChanges = () => {
        handleCloseSaveModal()
        setInputDataEdited(false)
        handleSelection(key)
        if (props.onDiscardManualEdits) {
          props.onDiscardManualEdits()
        } else {
          syncScenarioData()
        }
      }
    
      const handleClick = (key) => {
        setKey(key)
        if (inputDataEdited) {
          handleOpenSaveModal()
        }
        else {
          handleSelection(key)
        }
      }

      const handleRunOptimize = () => {
        handleCloseRerunModal()
        handleRunModel()
      }

      const reoptimizeNewScenario = () => {
        if (newScenarioName === '') {
          // show error
          setModalError(' *You must provide a name if creating a new scenario*')
          setShowModalError(true)

        } else {
          setShowModalError(false)
          handleCloseRerunModal()
          copyAndRunOptimization(newScenarioName)
        }
        
      }

      const handleEditNewScenarioName = (event: any) => {
        setNewScenarioName(event.target.value)
      }

      const handleClickGenerateSpreadsheet = () =>
        startDownload(signal => generateExcelFromMap(port, id, signal), name + '.xlsx');

      const handleValidateScenario = (solve = false) => {
        if (id === null || id === undefined) {
          setValidationError("No scenario selected.")
          setValidationResult(null)
          setOpenValidationDialog(true)
          return
        }
        setValidationLoading(true)
        setValidationError(null)
        setValidationResult(null)
        setOpenValidationDialog(true);
        const version = ++validationVersion.current;
        (solve ? checkScenarioFeasibility(port, id) : validateScenario(port, id))
          .then((data) => {
            if (validationVersion.current !== version) return;
            setValidationResult(data)
            syncScenarioData()
            setValidationLoading(false)
          })
          .catch((err) => {
            if (validationVersion.current !== version) return;
            console.error("error validating scenario: ", err)
            setValidationError(err instanceof Error ? err.message : 'Unable to validate scenario.')
            setValidationLoading(false)
          })
      }

      const handleAdvanceToOptimizationSetup = () => {
        if (id === null || id === undefined) {
          setValidationError("No scenario selected.")
          return
        }
        validationAdvancingRef.current = true;
        setValidationAdvancing(true)
        const version = ++validationVersion.current;
        const advanceRequest = props.runScenarioSave
          ? props.runScenarioSave(id, async () => {
              const response = await advanceToOptimizationSetup(port, id);
              return response?.data;
            }).then((saved) => ({ saved, hasData: Boolean(saved) }))
          : advanceToOptimizationSetup(port, id).then((response) => {
              if (response?.data && props.acceptSavedScenario) {
                props.acceptSavedScenario(response.data);
              }
              return { saved: response?.data ?? null, hasData: Boolean(response?.data) };
            });
        advanceRequest
          .then(({ hasData }) => {
            if (validationVersion.current !== version) return;
            if (!hasData) {
              syncScenarioData();
            }
            handleCloseValidationDialog()
            handleSelection(1)
          })
          .catch((err) => {
            if (validationVersion.current !== version) return;
            console.error("error advancing to optimization setup: ", err)
            setValidationError(err instanceof Error ? err.message : 'Unable to advance to optimization setup.')
            if (err instanceof ApiClientError && err.validation) setValidationResult(err.validation);
          })
          .finally(() => {
            validationAdvancingRef.current = false;
            if (validationVersion.current === version) setValidationAdvancing(false)
          })
      }

      const handleSelectValidationTable = (tableName: string) => {
        handleSetCategory?.(tableName)
        setOpenValidationDialog(false)
      }

      const validateScenarioButton = <Button
                                sx={styles.unfilled}
                                onClick={() => props.onRequestValidation ? props.onRequestValidation() : handleValidateScenario()}
                                disabled={props.saving || inputDataEdited || props.hasStagedAI || backgroundTasks?.some(t => String(t) === String(id))}
                                variant="outlined"
                                size="large"
                                startIcon={<FactCheckIcon /> }
                              >
                                Validate Scenario
                              </Button>

      const aiAssistantButton = isAIAvailable ? (
        <Button
          sx={isPanelOpen ? styles.filled : styles.unfilled}
          onClick={handleToggleAIPanel}
          variant={isPanelOpen ? "contained" : "outlined"}
          size="large"
          startIcon={<AutoAwesomeIcon />}
        >
          {status === "Incomplete" ? "AI Fill Inputs" : "AI Assistant"}
        </Button>
      ) : null;

  return ( 
    <Box sx={{ width: 500 }}>
      <CssBaseline />
      {downloadError && <ErrorBar errorMessage={downloadError} severity="error" setOpen={clearDownloadError} duration={8000} margin/>}
      <Paper sx={{ position: 'fixed', bottom: 0, left: '0px', right: 0, height: '60px', zIndex: 2 }} elevation={3}>
          {scenario ? 
            <Grid container sx={{marginTop: '10px'}}>
                <Grid item xs={3}>
                    <Box sx={{display: 'flex', justifyContent: 'flex-start', marginLeft:'10px'}}>
                        {section === 1 && <Button sx={styles.unfilled} onClick={() => handleSelection(0)} size="large" startIcon={<ArrowBackIcon />}>back </Button>}
                        {section === 2 && <Button sx={styles.unfilled} onClick={() => handleSelection(0)} size="large" startIcon={<ArrowBackIcon />}> review inputs &amp; settings </Button>}
                    </Box>
                </Grid>
                <Grid item xs={9}>
                    <Box sx={{display: 'flex', justifyContent: 'flex-end', marginRight:'10px'}}>
                        {section === 0 && (
                            status != "Incomplete" ?
                            <Box sx={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                              {validateScenarioButton}
                              {aiAssistantButton}
                              <Button
                                sx={styles.filled}
                                onClick={() => handleClick(1)}
                                disabled={Boolean(props.saving || props.hasStagedAI)}
                                variant="contained"
                                size="large"
                                endIcon={<ArrowForwardIcon /> }
                              >
                                continue to optimization
                              </Button>
                            </Box> : 
                            <Box sx={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                              {validateScenarioButton}
                              {aiAssistantButton}
                              <Button
                                sx={styles.filled}
                                onClick={handleClickGenerateSpreadsheet}
                                disabled={downloading || props.saving || inputDataEdited || Boolean(props.hasStagedAI)}
                                variant="contained"
                                size="large"
                                startIcon={<FileDownloadIcon />}
                              >
                                Generate Spreadsheet From Network
                              </Button>
                            </Box>
                        )}
                        {section === 1 && (
                          <Button
                            onClick={handleRunOptimize}
                            sx={styles.filled}
                            variant="contained"
                            size="large"
                            disabled={disableOptimize || props.saving || inputDataEdited || props.hasStagedAI}
                            endIcon={<ArrowForwardIcon /> }
                          >
                            Optimize
                          </Button>
                        )}
                        {(section === 2 && hasOverride) && (
                          <Button
                            onClick={() => setOpenRerunModal(true)}
                            sx={styles.filled}
                            variant="contained"
                            size="large"
                            disabled={disableOptimize || props.saving || inputDataEdited || props.hasStagedAI}
                            endIcon={<ArrowForwardIcon />}
                          >
                            Re-run Optimization
                          </Button>
                        )}
                    </Box>
                </Grid>
            </Grid>
          : 
          null}
        
      </Paper>
      <PopupModal
        hasTwoButtons
        open={openSaveModal}
        handleClose={handleCloseSaveModal}
        handleSave={handleSaveModal}
        handleButtonTwoClick={handleDiscardChanges}
        text="Do you want to save changes made to this table?"
        buttonText='Save'
        buttonColor='primary'
        buttonVariant='contained'
        buttonTwoText='Discard'
        buttonTwoColor='error'
        buttonTwoVariant='outlined'
        width={400}
      />
      <PopupModal
        hasInput
        hasTwoButtons
        open={openRerunModal}
        handleClose={handleCloseRerunModal}
        handleSave={reoptimizeNewScenario}
        handleButtonTwoClick={handleRunOptimize}
        text="Would you like to create a new copy of this scenario for this optimization, or overwrite the current scenario?"
        buttonText='Create New Scenario'
        buttonColor='primary'
        buttonVariant='contained'
        buttonTwoText='Overwrite Current Scenario'
        buttonTwoColor='secondary'
        buttonTwoVariant='outlined'
        inputText={newScenarioName}
        textLabel={'New Scenario Name'}
        width={850}
        iconOne={<AddIcon/>}
        iconTwo={<ArrowForwardIcon/>}
        handleEditText={handleEditNewScenarioName}
        showError={showModalError}
        errorText={modalError}
      />
      <ScenarioValidationDialog
        open={openValidationDialog}
        loading={validationLoading}
        advancing={validationAdvancing}
        error={validationError}
        result={validationResult}
        onAdvance={handleAdvanceToOptimizationSetup}
        onSelectTable={handleSelectValidationTable}
        onCheckFeasibility={() => handleValidateScenario(true)}
        onSelectIssue={issue => { setOpenValidationDialog(false); props.focusInputIssue?.(issue); }}
        onAskAI={isAIAvailable && !isAIRunning ? handleFixValidationWithAI : undefined}
        onClose={handleCloseValidationDialog}
      />
    </Box>
  );

}
