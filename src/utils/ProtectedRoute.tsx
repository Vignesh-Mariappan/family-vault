import { Navigate, useLocation } from 'react-router-dom';
import { auth } from '@/firebase/firebase';
import { useAuthState } from 'react-firebase-hooks/auth';

interface ProtectedRouteProps {
	children: React.ReactNode;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
	const [user, loading] = useAuthState(auth);
	const location = useLocation();

	// Firebase restores the session asynchronously on page load. Until it has,
	// `user` is null even for a signed-in user, so redirecting now would bounce
	// every refresh / deep link to /login (and from there to Home).
	if (loading) {
		return null;
	}

	if (!user) {
		// Remember where the user was headed so Login can send them back.
		return <Navigate to="/login" replace state={{ from: location }} />;
	}

	return <>{children}</>;
};

export default ProtectedRoute;
