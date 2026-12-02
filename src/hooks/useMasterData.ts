import { useState, useEffect } from 'react';

interface Machine {
  id: string;
  name: string;
  type: string;
}

interface Tool {
  id: string;
  name: string;
  unit: string;
}

interface Project {
  code: string;
  name: string;
  customer: string;
}

interface MasterData {
  machines: Machine[];
  tools: Tool[];
  operators: string[];
  inspectors: string[];
  projects: Project[];
}

export const useMasterData = () => {
  const [masterData, setMasterData] = useState<MasterData>({
    machines: [],
    tools: [],
    operators: [],
    inspectors: [],
    projects: []
  });

  useEffect(() => {
    const defaultMasterData: MasterData = {
      machines: [],
      tools: [],
      operators: [],
      inspectors: [],
      projects: [],
    };

    setMasterData(defaultMasterData);
  }, []);

  const getMachineByName = (name: string) => {
    return masterData.machines.find(machine => machine.name === name);
  };

  const getToolByName = (name: string) => {
    return masterData.tools.find(tool => tool.name === name);
  };

  const getProjectByCode = (code: string) => {
    const projectCode = code.startsWith('AL-') ? code : `AL-${code}`;
    return masterData.projects.find(project => project.code === projectCode);
  };

  return {
    masterData,
    getMachineByName,
    getToolByName,
    getProjectByCode
  };
};