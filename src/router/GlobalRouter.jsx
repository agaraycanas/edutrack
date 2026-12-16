import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import Login from '../views/auth/Login'
import Home from '../views/dashboard/Home'
import Register from '../views/auth/Register'
import Approvals from '../views/management/Approvals'
import Users from '../views/management/Users'
import AcademicYears from '../views/management/AcademicYears'
import Departments from '../views/management/Departments'
import Studies from '../views/management/Studies'
import Groups from '../views/management/Groups'
import Subjects from '../views/management/Subjects'
import TeachingAssignments from '../views/management/TeachingAssignments'
import Holidays from '../views/management/Holidays'
import Schedules from '../views/profesor/Schedules'
import Syllabuses from '../views/profesor/Syllabuses'
import SyllabusTracking from '../views/profesor/SyllabusTracking'
import Absences from '../views/profesor/Absences'
import StudentsRoster from '../views/profesor/StudentsRoster'
import ProfessorSurveys from '../views/profesor/ProfessorSurveys'
import GenerateSummary from '../views/management/GenerateSummary'
import DepartmentSurveys from '../views/management/DepartmentSurveys'
import StudentSurveys from '../views/student/StudentSurveys'
import DashboardLayout from '../layouts/DashboardLayout'
import { ProtectedRoute } from '../components/ProtectedRoute'

export function GlobalRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/encuestas" element={<StudentSurveys />} />
        <Route path="/encuestas/g/:groupCode" element={<StudentSurveys />} />
        <Route path="/encuestas/:instanciaId" element={<StudentSurveys />} />
        
        {/* Dashboard Routes with Shared Layout */}
        <Route element={
          <ProtectedRoute>
            <DashboardLayout />
          </ProtectedRoute>
        }>
          <Route path="/home" element={<Home />} />
          <Route path="/approvals" element={<Approvals />} />
          <Route path="/users" element={<Users />} />
          <Route path="/academic-years" element={<AcademicYears />} />
          <Route path="/departments" element={<Departments />} />
          <Route path="/studies" element={<Studies />} />
          <Route path="/groups" element={<Groups />} />
          <Route path="/subjects" element={<Subjects />} />
          <Route path="/teaching-assignments" element={<TeachingAssignments />} />
          <Route path="/management/resumen" element={<GenerateSummary />} />
          <Route path="/management/alumnado" element={<StudentsRoster />} />
          <Route path="/management/encuestas" element={<DepartmentSurveys />} />
          <Route path="/holidays" element={<Holidays />} />
          
          {/* Profesor Routes */}
          <Route path="/profesor/horarios" element={<Schedules />} />
          <Route path="/profesor/programaciones" element={<Syllabuses />} />
          <Route path="/profesor/programaciones/:id/seguimiento" element={<SyllabusTracking />} />
          <Route path="/profesor/ausencias" element={<Absences />} />
          <Route path="/profesor/alumnado" element={<StudentsRoster />} />
          <Route path="/profesor/encuestas" element={<ProfessorSurveys />} />
        </Route>

        <Route path="/register" element={
          <ProtectedRoute>
            <Register />
          </ProtectedRoute>
        } />

        <Route path="/" element={<Navigate to="/home" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
