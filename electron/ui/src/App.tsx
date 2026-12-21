// src/App.tsx
import "./App.css";
import React, { useEffect, useRef } from "react";
import { Routes, Route, useLocation, useNavigate, Navigate } from "react-router-dom";
import "@fontsource/roboto/300.css";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";

import { ThemeProvider } from "@mui/material/styles";
import { appTheme } from "./theme";

import Header from "./components/Header/Header";
import Dashboard from "./views/Dashboard/Dashboard";
import ScenarioList from "./views/ScenarioList/ScenarioList";
import ScenarioCompare from "./views/ScenarioCompare/ScenarioCompare";
import LandingPage from "./views/LandingPage/LandingPage";
import ModelCompletionBar from "./components/ModelCompletionBar/ModelCompletionBar";
import AIPromptStatusBar from "./components/AIPromptStatusBar/AIPromptStatusBar";

import { ScenarioProvider, useScenario } from "./context/ScenarioContext";
import { AIPromptProvider, useOptionalAIPrompt } from "./context/AIPromptContext";

function AppInner(): React.ReactElement {
  const {
    // state
    scenarios,
    showCompletedOptimization,

    // completion bar
    handleCloseFinishedOptimizationDialog,
    goToModelResults,
  } = useScenario();
  const { isPanelOpen, closePanel, clearConversation } = useOptionalAIPrompt();
  const location = useLocation();
  const seenScenarioIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (location.pathname !== "/scenario" && isPanelOpen) {
      closePanel?.();
    }
  }, [location.pathname, isPanelOpen, closePanel]);

  useEffect(() => {
    const currentIds = new Set(Object.keys(scenarios || {}));
    seenScenarioIdsRef.current.forEach(prevId => {
      if (!currentIds.has(prevId)) {
        clearConversation?.(prevId);
      }
    });
    seenScenarioIdsRef.current = currentIds;
  }, [scenarios, clearConversation]);

  return (
    <ThemeProvider theme={appTheme}>
      <div className="App">
        <Header/>

        <Routes>
          <Route
            path="/"
            element={
              <LandingPage/>
            }
          />

          <Route
            path="/scenarios"
            element={
              <ScenarioList/>
            }
          />

          {/*
            TODO: Send ID as parameter here.
          */}
          <Route
            path="/scenario"
            element={
              <Dashboard/>
            }
          />

          <Route
            path="/compare"
            element={
              <ScenarioCompare/>
            }
          />

          <Route path="*" element={<Navigate replace to="/" />} />
        </Routes>

        {showCompletedOptimization && <ModelCompletionBar/>}
        <AIPromptStatusBar/>
      </div>
    </ThemeProvider>
  );
}

function App(): React.ReactElement {
  const navigate = useNavigate();

  return (
    <ScenarioProvider navigate={navigate}>
      <AIPromptProvider defaultAIEnabled={false}>
        <AppInner />
      </AIPromptProvider>
    </ScenarioProvider>
  );
}

export default App;
