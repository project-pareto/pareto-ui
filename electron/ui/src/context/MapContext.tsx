import React, { createContext, useContext, useEffect, useState } from "react";
import { reverseMapCoordinates, convertMapDataToBackendFormat, generateNewName, reconcilePipelineSegmentLengths, reconcilePipelineOutgoingNodes, getAllowedPipelineConnectionCandidates } from "../util";
import { useApp } from '../AppContext';
import { useScenario } from './ScenarioContext';
import { uploadAdditionalMap } from "../services/app.service";
import type { Scenario } from "../types";
import type { CoordinateTuple, MapData, MapContextData, MapEditorNode, SelectedNodeState, MapContextValue, MapProviderProps } from "../types";

// Create the context
const MapContext = createContext<MapContextValue | undefined>(undefined);

// Provider component
export const MapProvider: React.FC<MapProviderProps> = ({ children, scenario, handleUpdateScenario, disabled = false }) => {
    const { port } = useApp();
    const { acceptSavedScenario, runScenarioSave } = useScenario();
    const [ lineData, setLineData ] = useState<MapEditorNode[]>([]);
    const [ nodeData, setNodeData ] = useState<MapEditorNode[]>([]);
    const [networkMapData, setNetworkMapData] = useState<MapContextData>([] as []);
    const [selectedNode, setSelectedNode] = useState<SelectedNodeState | null>(null);
    const [showNetworkNode, setShowNetworkNode] = useState<boolean>(false);
    const [showNetworkPipeline, setShowNetworkPipeline] = useState<boolean>(false);
    const [creatingNewNode, setCreatingNewNode] = useState<boolean>(false);
    const [selectingPipelineConnectionFromMap, setSelectingPipelineConnectionFromMap] = useState<boolean>(false);
    const [pipelineConnectionSelectionIndex, setPipelineConnectionSelectionIndex] = useState<number | null>(null);
    const currentlyCreatingPipeline: boolean = Boolean(showNetworkPipeline && selectedNode && creatingNewNode);
    const currentlyCreatingNode: boolean = Boolean(showNetworkNode && selectedNode && creatingNewNode);
    const deselectActiveNode = (): void => {
        setSelectedNode(null);
        setShowNetworkNode(false);
        setShowNetworkPipeline(false);
        setCreatingNewNode(false);
        setSelectingPipelineConnectionFromMap(false);
        setPipelineConnectionSelectionIndex(null);
    }

    useEffect(() => {
        deselectActiveNode();
    }, [scenario?.id, scenario?.input_revision]);

    useEffect(() => {
        if (!disabled) return;
        setSelectingPipelineConnectionFromMap(false);
        setPipelineConnectionSelectionIndex(null);
        if (creatingNewNode) {
            deselectActiveNode();
        }
    }, [disabled, creatingNewNode]);

    const addNode = (): void => {
        if (disabled) return;
        setSelectingPipelineConnectionFromMap(false);
        setPipelineConnectionSelectionIndex(null);
        const newNode: SelectedNodeState = {
            node: {
                "name": generateNewName(nodeData, "Node"),
                "nodeType": networkMapData?.defaultNode || "NetworkNode",
                "coordinates": [0, 0] as CoordinateTuple,
                node_type: "node",
            },
            idx: nodeData?.length,
        }
        setSelectedNode(newNode);
        setShowNetworkNode(true);
        setCreatingNewNode(true);
    };

    const addPipeline = (): void => {
        if (disabled) return;
        setSelectingPipelineConnectionFromMap(false);
        setPipelineConnectionSelectionIndex(null);
        const newPipeline: SelectedNodeState = {
            node: {
                name: generateNewName(lineData, "Pipeline"),
                nodes: [],
                node_type: "path"
            },
            idx: lineData?.length,
        }
        setSelectedNode(newPipeline);
        setShowNetworkPipeline(true);
        setCreatingNewNode(true);
    };

    const handleMapClick = (coords: CoordinateTuple): void => {
        if (creatingNewNode) {
            if (disabled) return;
            // If we are creating a new node, use the location on the map that is clicked to set the coordinates.
            const nodeCoordinates = reverseMapCoordinates(coords) as CoordinateTuple;
            if (showNetworkNode) { // if type node
                const newSelectedNode: SelectedNodeState = {
                    ...(selectedNode as SelectedNodeState),
                    node: {
                        ...(selectedNode as SelectedNodeState).node,
                        coordinates: nodeCoordinates,
                    },
                }
                setSelectedNode(newSelectedNode);
                saveNodeChanges(newSelectedNode.node, false)
            } else if (showNetworkPipeline) { // if type pipeline

            }
        } else {
            deselectActiveNode();
        }
    }

    const addPipelineConnection = (newConnectingNode: MapEditorNode): void => {
        setSelectedNode((data: SelectedNodeState | null) => {
            if (!data) return data;
            const prev = { ...data.node } as MapEditorNode;
            const prevNodes = prev.nodes || [];
            const updatedNodeList = reconcilePipelineOutgoingNodes(
                [...prevNodes, { name: newConnectingNode.name, coordinates: newConnectingNode.coordinates }],
                prevNodes, nodeData
            );
            const lengths = reconcilePipelineSegmentLengths(updatedNodeList, prevNodes, prev.lengths);
            const node = {
                ...prev,
                nodes: updatedNodeList,
                lengths,
            } as MapEditorNode;
            return {
                ...data,
                node,
            } as SelectedNodeState;
        });
    };

    const replacePipelineConnection = (connectionIdx: number, replacementNode: MapEditorNode): void => {
        setSelectedNode((data: SelectedNodeState | null) => {
            if (!data) return data;
            const prev = { ...data.node } as MapEditorNode;
            const prevNodes = prev.nodes || [];
            const nextNodes = prevNodes.map((existingNode, idx) =>
                idx === connectionIdx
                    ? { ...existingNode, name: replacementNode.name, coordinates: replacementNode.coordinates }
                    : existingNode
            );
            const updatedNodeList = reconcilePipelineOutgoingNodes(nextNodes, prevNodes, nodeData);
            const lengths = reconcilePipelineSegmentLengths(updatedNodeList, prevNodes, prev.lengths);
            const node = {
                ...prev,
                nodes: updatedNodeList,
                lengths,
            } as MapEditorNode;
            return {
                ...data,
                node,
            } as SelectedNodeState;
        });
    };

    const clickNode = (node: MapEditorNode, idx: number): void => {
        if (selectedNode?.node?.node_type === "path" && selectingPipelineConnectionFromMap) {
            if (disabled) return;
            const pipelineNodes = selectedNode.node.nodes || [];
            // Reuse the same candidate filter as the editor dropdowns so map picks and form picks behave identically.
            const allowedCandidates = getAllowedPipelineConnectionCandidates(nodeData, pipelineNodes, pipelineConnectionSelectionIndex);
            const canUseSelectedNode = allowedCandidates.some((candidate) => candidate.name === node.name);
            if (!canUseSelectedNode) {
                return;
            }
            if (pipelineConnectionSelectionIndex === null) {
                addPipelineConnection(node)
            } else {
                replacePipelineConnection(pipelineConnectionSelectionIndex, node);
            }
            setSelectingPipelineConnectionFromMap(false);
            setPipelineConnectionSelectionIndex(null);
        } else {
            setSelectingPipelineConnectionFromMap(false);
            setPipelineConnectionSelectionIndex(null);
            setCreatingNewNode(false);
            setSelectedNode({node, idx});
            setShowNetworkNode(true);
            setShowNetworkPipeline(false);
        }
    }

    const clickPipeline = (node: MapEditorNode, idx: number): void => {
        // console.log(node)
        setSelectingPipelineConnectionFromMap(false);
        setPipelineConnectionSelectionIndex(null);
        setCreatingNewNode(false);
        setSelectedNode({node, idx});
        setShowNetworkPipeline(true);
        setShowNetworkNode(false);
    }

    const saveNodeChanges = (updatedNode: MapEditorNode, deselectAfterwards: boolean = true): void => {
        if (disabled) return;
        const idx = selectedNode?.idx;
        let nodeList: MapEditorNode[];
        let update: MapEditorNode[];
        let updateKey: "all_nodes" | "arcs" | undefined;
        if (showNetworkNode) {
            nodeList = [...nodeData];
            updateKey = "all_nodes";
        }
        else if (showNetworkPipeline) {
            nodeList = [...lineData];
            updateKey = "arcs";
        }
        if (creatingNewNode) {
            update = [
                ...nodeList,
                updatedNode
            ]
        }
        else if (selectedNode) {
            const updatedNodeList = [...nodeList].map((n, i) =>
                i === idx ? updatedNode : n
            );
            update = [
                ...updatedNodeList,
            ]
        } else {
            console.error("No node selected, cannot save changes")
            return;
        }
        let backendUpdate: Pick<MapData, 'all_nodes' | 'arcs'>;
        if (showNetworkNode) {
            backendUpdate = convertMapDataToBackendFormat(update, undefined);
        } else {
            backendUpdate = convertMapDataToBackendFormat(null, update);
        }
        const updatedScenario: Scenario = {
            ...scenario,
            data_input: {
                ...scenario?.data_input,
                map_data: {
                    ...scenario?.data_input?.map_data,
                    [updateKey]: backendUpdate[updateKey],
                }
            }
        }

        if (showNetworkNode && !creatingNewNode && selectedNode?.node.name !== updatedNode.name) {
            updatedScenario.data_input.map_data._node_renames = {[selectedNode.node.name]: updatedNode.name};
        }
        handleUpdateScenario(updatedScenario, false, "map")
        deselectActiveNode();
    }

    const deleteSelectedNode = (): void => {
        if (disabled) return;
        const idx = selectedNode?.idx;
        let updateKey: "all_nodes" | "arcs" | undefined;
        let backendUpdate: MapData['all_nodes'] | MapData['arcs'];
        if (showNetworkNode) {
            const updatedList = [...nodeData];
            updatedList.splice(idx, 1);
            const formattedUpdate = convertMapDataToBackendFormat(updatedList, undefined);
            updateKey = "all_nodes";
            backendUpdate = formattedUpdate[updateKey];
        }
        else if (showNetworkPipeline) {
            const updatedList = [...lineData];
            updatedList.splice(idx, 1);
            const formattedUpdate = convertMapDataToBackendFormat(null, updatedList);
            updateKey = "arcs";
            backendUpdate = formattedUpdate[updateKey];
        }
        
        const updatedScenario: Scenario = {
            ...scenario,
            data_input: {
                ...scenario?.data_input,
                map_data: {
                    ...scenario?.data_input?.map_data,
                    [updateKey]: backendUpdate,
                }
            }
        }

        handleUpdateScenario(updatedScenario, false, "map")
        deselectActiveNode();
    }

    const handleFileUpload = async (file: File, defaultNodeType?: string): Promise<void> => {
        if (disabled) return;
        const formData = new FormData();
        formData.append('file', file, file.name);

        if (runScenarioSave && scenario?.id !== undefined) {
            await runScenarioSave(scenario.id, () => uploadAdditionalMap(port, formData, scenario?.id, defaultNodeType));
        } else {
            acceptSavedScenario(await uploadAdditionalMap(port, formData, scenario?.id, defaultNodeType));
        }
    }

    const value: MapContextValue = {
        networkMapData,
        setNetworkMapData,
        selectedNode,
        setSelectedNode,
        showNetworkNode,
        setShowNetworkNode,
        showNetworkPipeline,
        setShowNetworkPipeline,
        addNode,
        addPipeline,
        clickNode,
        clickPipeline,
        saveNodeChanges,
        nodeData,
        setNodeData,
        lineData,
        setLineData,
        handleMapClick,
        availableNodes: nodeData,
        creatingNewNode,
        selectingPipelineConnectionFromMap,
        setSelectingPipelineConnectionFromMap,
        pipelineConnectionSelectionIndex,
        setPipelineConnectionSelectionIndex,
        deleteSelectedNode,
        currentlyCreatingPipeline,
        currentlyCreatingNode,
        handleFileUpload,
        nodeType: showNetworkNode ? "node" : showNetworkPipeline ? "pipeline" : null,
    };

    return <MapContext.Provider value={value}>{children}</MapContext.Provider>;
};

// Custom hook
export const useMapValues = (): MapContextValue => {
    const ctx = useContext(MapContext);
    if (!ctx) {
        throw new Error("useMapValues must be used within a MapProvider");
    }
    return ctx;
};
