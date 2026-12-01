import { Navigate } from "react-router-dom";

export default function SurveyRedirect() {
  return <Navigate to="/alumni/responses" replace />;
}
