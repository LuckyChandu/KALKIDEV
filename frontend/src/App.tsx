import { Routes, Route, Navigate } from "react-router-dom";
import AppShell from "@/components/AppShell";
import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";
import Projects from "@/pages/Projects";
import ProjectWorkspace from "@/pages/ProjectWorkspace";
import References from "@/pages/References";
import Documents from "@/pages/Documents";
import Approvals from "@/pages/Approvals";
import Accounting from "@/pages/Accounting";
import Registers from "@/pages/Registers";
import Reports from "@/pages/Reports";
import Admin from "@/pages/Admin";
import MasterData from "@/pages/MasterData";
import Tasks from "@/pages/Tasks";
import Gst from "@/pages/Gst";

// One <Route> per page in src/pages; BrowserRouter already wraps this in main.tsx.
export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<AppShell />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/:id" element={<ProjectWorkspace />} />
        <Route path="/references" element={<References />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/approvals" element={<Approvals />} />
        <Route path="/accounting" element={<Accounting />} />
        <Route path="/registers" element={<Registers />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/master" element={<MasterData />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/gst" element={<Gst />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
