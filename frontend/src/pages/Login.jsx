import React, { useState, useEffect } from 'react';
import { Key, User, ShieldCheck, GraduationCap, ArrowRight, AlertCircle, Loader, Eye, EyeOff } from 'lucide-react';
import api from '../api';
import '../styles/login.css';

const Login = ({ onLoginSuccess }) => {
    const [mode, setMode] = useState('login'); // 'login' | 'register' | 'setup-admin'
    const [hasAdmin, setHasAdmin] = useState(true);
    const [activeRole, setActiveRole] = useState('admin');
    const [showPassword, setShowPassword] = useState(false);
    const [showRegisterPassword, setShowRegisterPassword] = useState(false);
    const [showRegisterConfirmPassword, setShowRegisterConfirmPassword] = useState(false);
    const [credentials, setCredentials] = useState({
        username: '',
        password: ''
    });
    const [registerData, setRegisterData] = useState({
        full_name: '',
        school_pseudocode: '',
        username: '',
        password: '',
        confirm_password: ''
    });
    const [setupData, setSetupData] = useState({
        full_name: '',
        username: '',
        password: '',
        confirm_password: ''
    });
    const [status, setStatus] = useState({ loading: false, error: null });
    const [focusedField, setFocusedField] = useState(null);

    useEffect(() => {
        let active = true;
        api.get('/auth/setup-status')
            .then((res) => {
                if (active && typeof res.data?.has_admin === 'boolean') {
                    setHasAdmin(res.data.has_admin);
                }
            })
            .catch(() => {});
        return () => {
            active = false;
        };
    }, []);

    const handleRoleSwitch = (role) => {
        setActiveRole(role);
        setCredentials({
            username: '',
            password: ''
        });
        setStatus({ loading: false, error: null });
    };

    const handleChange = (e) => {
        setCredentials({ ...credentials, [e.target.name]: e.target.value });
    };

    const handleRegisterChange = (e) => {
        setRegisterData({ ...registerData, [e.target.name]: e.target.value });
    };

    const handleSetupChange = (e) => {
        setSetupData({ ...setupData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setStatus({ loading: true, error: null });

        const formData = new URLSearchParams();
        formData.append('username', credentials.username);
        formData.append('password', credentials.password);

        try {
            const response = await api.post('/auth/login', formData, {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
            });

            const { access_token, role, full_name, school_pseudocode } = response.data;

            localStorage.setItem('token', access_token);
            localStorage.setItem('role', role);
            if (full_name) localStorage.setItem('full_name', full_name);
            else localStorage.removeItem('full_name');
            if (school_pseudocode) localStorage.setItem('school_pseudocode', school_pseudocode);
            else localStorage.removeItem('school_pseudocode');

            onLoginSuccess({ role, school: school_pseudocode, fullName: full_name });
        } catch (err) {
            setStatus({
                loading: false,
                error: err.response?.data?.detail || 'Connection failed. Is the backend running?'
            });
        }
    };

    const handleRegisterSubmit = async (e) => {
        e.preventDefault();
        setStatus({ loading: true, error: null });

        if (registerData.password !== registerData.confirm_password) {
            setStatus({ loading: false, error: 'Passwords do not match.' });
            return;
        }

        if (!registerData.school_pseudocode || !registerData.username || !registerData.password || !registerData.full_name) {
            setStatus({ loading: false, error: 'Please fill all required fields.' });
            return;
        }

        let registered = false;
        try {
            await api.post('/auth/register-principal', {
                full_name: registerData.full_name,
                school_pseudocode: registerData.school_pseudocode,
                username: registerData.username,
                password: registerData.password
            });
            registered = true;

            const formData = new URLSearchParams();
            formData.append('username', registerData.username);
            formData.append('password', registerData.password);

            const loginResponse = await api.post('/auth/login', formData, {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
            });

            const { access_token, role, full_name, school_pseudocode } = loginResponse.data;

            localStorage.setItem('token', access_token);
            localStorage.setItem('role', role);
            if (full_name) localStorage.setItem('full_name', full_name);
            else localStorage.removeItem('full_name');
            if (school_pseudocode) localStorage.setItem('school_pseudocode', school_pseudocode);
            else localStorage.removeItem('school_pseudocode');

            onLoginSuccess({ role, school: school_pseudocode, fullName: full_name });
        } catch (err) {
            if (registered) {
                setMode('login');
                setActiveRole('principal');
                setCredentials({ username: registerData.username, password: '' });
                setStatus({
                    loading: false,
                    error: 'Account created! Please sign in with your new credentials.'
                });
            } else {
                setStatus({
                    loading: false,
                    error: err.response?.data?.detail || 'Registration failed. Please try again.'
                });
            }
        }
    };

    const handleSetupAdminSubmit = async (e) => {
        e.preventDefault();
        setStatus({ loading: true, error: null });

        if (setupData.password !== setupData.confirm_password) {
            setStatus({ loading: false, error: 'Passwords do not match.' });
            return;
        }

        try {
            const response = await api.post('/auth/setup-admin', {
                full_name: setupData.full_name.trim(),
                username: setupData.username.trim(),
                password: setupData.password,
            });
            const { access_token, role, full_name, school_pseudocode } = response.data;
            localStorage.setItem('token', access_token);
            localStorage.setItem('role', role);
            if (full_name) localStorage.setItem('full_name', full_name);
            else localStorage.removeItem('full_name');
            if (school_pseudocode) localStorage.setItem('school_pseudocode', school_pseudocode);
            else localStorage.removeItem('school_pseudocode');

            setHasAdmin(true);
            onLoginSuccess({ role, school: school_pseudocode, fullName: full_name });
        } catch (err) {
            setStatus({
                loading: false,
                error: err.response?.data?.detail || 'Initial administrator setup failed.'
            });
        }
    };

    const roleOptions = [
        { id: 'admin', label: 'Administrator', icon: ShieldCheck, color: 'var(--accent-blue)' },
        { id: 'principal', label: 'Principal', icon: GraduationCap, color: 'var(--accent-purple)' }
    ];

    return (
        <div className="login-container">
            <div className="login-background" />

            <div className="login-content">
                <div className="login-left">
                    <div className="login-header">
                        <div className="gov-emblem-pill">
                            <ShieldCheck size={14} />
                            <span>Ministry of Education • Samagra Shiksha</span>
                        </div>
                        <div className="login-logo-wrapper">
                            <div className="login-logo">
                                <img src="/SG.png" alt="ShikshaGuard Logo" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                            </div>
                        </div>
                        <h1 className="login-title">ShikshaGuard Portal</h1>
                        <p className="login-subtitle">
                            Official School Infrastructure Assessment, Budget Validation &amp; UDISE+ Governance Platform.
                        </p>
                        <div className="gov-trust-badges">
                            <span className="gov-trust-chip">
                                <ShieldCheck size={15} color="var(--status-approved)" /> UDISE+ Verified
                            </span>
                            <span className="gov-trust-chip">
                                <GraduationCap size={15} color="var(--accent-blue)" /> SOR &amp; AI Audited
                            </span>
                            <span className="gov-trust-chip">
                                <User size={15} color="var(--accent-amber)" /> Role-Based Access
                            </span>
                        </div>
                    </div>
                </div>

                <div className="login-right">
                    <div className="login-card">
                        {mode === 'login' ? (
                            <>
                                <div className="role-selector" role="tablist" aria-label="Select portal role">
                                    {roleOptions.map((role) => {
                                        const IconComponent = role.icon;
                                        const isActive = activeRole === role.id;
                                        return (
                                            <button
                                                key={role.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={isActive}
                                                className={`role-button ${isActive ? 'active' : ''}`}
                                                onClick={() => handleRoleSwitch(role.id)}
                                            >
                                                <div className="role-button-content">
                                                    <IconComponent
                                                        size={18}
                                                        color={isActive ? role.color : 'var(--text-muted)'}
                                                    />
                                                    <span>{role.label}</span>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>

                                <form onSubmit={handleSubmit} className="login-form">
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="login-username">
                                            <User size={15} />
                                            <span>Username</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'username' ? 'focused' : ''}`}>
                                            <input
                                                id="login-username"
                                                type="text"
                                                name="username"
                                                className="login-input"
                                                placeholder="Enter your username"
                                                required
                                                value={credentials.username}
                                                onChange={handleChange}
                                                onFocus={() => setFocusedField('username')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                        </div>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="login-password">
                                            <Key size={15} />
                                            <span>Password</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'password' ? 'focused' : ''}`}>
                                            <input
                                                id="login-password"
                                                type={showPassword ? 'text' : 'password'}
                                                name="password"
                                                className="login-input"
                                                placeholder="Enter your password"
                                                required
                                                value={credentials.password}
                                                onChange={handleChange}
                                                onFocus={() => setFocusedField('password')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                            <button
                                                type="button"
                                                className="password-toggle"
                                                onClick={() => setShowPassword(!showPassword)}
                                                aria-label={showPassword ? 'Hide password' : 'Show password'}
                                                title={showPassword ? 'Hide password' : 'Show password'}
                                            >
                                                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                            </button>
                                        </div>
                                    </div>

                                    {status.error && (
                                        <div className="error-alert" role="alert">
                                            <AlertCircle size={17} style={{ flexShrink: 0 }} />
                                            <span>{status.error}</span>
                                        </div>
                                    )}

                                    <button
                                        type="submit"
                                        className="login-button"
                                        disabled={status.loading}
                                    >
                                        {status.loading ? (
                                            <>
                                                <Loader size={17} className="spinner" />
                                                <span>Authenticating...</span>
                                            </>
                                        ) : (
                                            <>
                                                <span>Sign In as {activeRole === 'admin' ? 'Administrator' : 'Principal'}</span>
                                                <ArrowRight size={17} />
                                            </>
                                        )}
                                    </button>

                                    {activeRole === 'admin' && !hasAdmin && (
                                        <div className="register-footer">
                                            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: '0.45rem' }}>
                                                No administrator is configured on this database yet.
                                            </p>
                                            <button
                                                type="button"
                                                className="register-link-btn"
                                                onClick={() => {
                                                    setMode('setup-admin');
                                                    setStatus({ loading: false, error: null });
                                                }}
                                            >
                                                Set Up Initial Admin Account
                                            </button>
                                        </div>
                                    )}

                                    {activeRole === 'principal' && (
                                        <div className="register-footer">
                                            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: '0.45rem' }}>
                                                New Principal?
                                            </p>
                                            <button
                                                type="button"
                                                className="register-link-btn"
                                                onClick={() => {
                                                    setMode('register');
                                                    setStatus({ loading: false, error: null });
                                                }}
                                            >
                                                Create Account with UDISE
                                            </button>
                                        </div>
                                    )}
                                </form>
                            </>
                        ) : mode === 'setup-admin' ? (
                            <>
                                <div style={{ marginBottom: '1.35rem' }}>
                                    <h2 style={{ fontSize: '1.35rem', fontWeight: 800, margin: '0 0 0.3rem' }}>
                                        Initialize Administrator
                                    </h2>
                                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: 0 }}>
                                        Create the initial administrator credentials (can be updated later inside Account &amp; Security).
                                    </p>
                                </div>

                                <form onSubmit={handleSetupAdminSubmit} className="login-form">
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="setup-fullname">
                                            <User size={15} />
                                            <span>Full Name</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'setup_full_name' ? 'focused' : ''}`}>
                                            <input
                                                id="setup-fullname"
                                                type="text"
                                                name="full_name"
                                                className="login-input"
                                                placeholder="System Administrator"
                                                required
                                                value={setupData.full_name}
                                                onChange={handleSetupChange}
                                                onFocus={() => setFocusedField('setup_full_name')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                        </div>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="setup-username">
                                            <ShieldCheck size={15} />
                                            <span>Admin Username</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'setup_username' ? 'focused' : ''}`}>
                                            <input
                                                id="setup-username"
                                                type="text"
                                                name="username"
                                                className="login-input"
                                                placeholder="Choose an admin username"
                                                minLength={3}
                                                required
                                                value={setupData.username}
                                                onChange={handleSetupChange}
                                                onFocus={() => setFocusedField('setup_username')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                        </div>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="setup-password">
                                            <Key size={15} />
                                            <span>Password</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'setup_password' ? 'focused' : ''}`}>
                                            <input
                                                id="setup-password"
                                                type={showRegisterPassword ? 'text' : 'password'}
                                                name="password"
                                                className="login-input"
                                                placeholder="Minimum 6 characters"
                                                minLength={6}
                                                required
                                                value={setupData.password}
                                                onChange={handleSetupChange}
                                                onFocus={() => setFocusedField('setup_password')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                            <button
                                                type="button"
                                                className="password-toggle"
                                                onClick={() => setShowRegisterPassword(!showRegisterPassword)}
                                                aria-label={showRegisterPassword ? 'Hide password' : 'Show password'}
                                            >
                                                {showRegisterPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                            </button>
                                        </div>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="setup-confirm">
                                            <Key size={15} />
                                            <span>Confirm Password</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'setup_confirm' ? 'focused' : ''}`}>
                                            <input
                                                id="setup-confirm"
                                                type={showRegisterConfirmPassword ? 'text' : 'password'}
                                                name="confirm_password"
                                                className="login-input"
                                                placeholder="Confirm password"
                                                required
                                                value={setupData.confirm_password}
                                                onChange={handleSetupChange}
                                                onFocus={() => setFocusedField('setup_confirm')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                            <button
                                                type="button"
                                                className="password-toggle"
                                                onClick={() => setShowRegisterConfirmPassword(!showRegisterConfirmPassword)}
                                                aria-label={showRegisterConfirmPassword ? 'Hide password' : 'Show password'}
                                            >
                                                {showRegisterConfirmPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                            </button>
                                        </div>
                                    </div>

                                    {status.error && (
                                        <div className="error-alert" role="alert">
                                            <AlertCircle size={17} style={{ flexShrink: 0 }} />
                                            <span>{status.error}</span>
                                        </div>
                                    )}

                                    <button type="submit" className="login-button" disabled={status.loading}>
                                        {status.loading ? (
                                            <>
                                                <Loader size={17} className="spinner" />
                                                <span>Configuring Admin...</span>
                                            </>
                                        ) : (
                                            <>
                                                <span>Create &amp; Sign In</span>
                                                <ArrowRight size={17} />
                                            </>
                                        )}
                                    </button>

                                    <div className="register-footer">
                                        <button
                                            type="button"
                                            className="register-link-btn"
                                            onClick={() => {
                                                setMode('login');
                                                setStatus({ loading: false, error: null });
                                            }}
                                        >
                                            Back to Sign In
                                        </button>
                                    </div>
                                </form>
                            </>
                        ) : (
                            <>
                                <div style={{ marginBottom: '1.35rem' }}>
                                    <h2 style={{ fontSize: '1.35rem', fontWeight: 800, margin: '0 0 0.3rem' }}>
                                        Register as Principal
                                    </h2>
                                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: 0 }}>
                                        Create your account using your school&apos;s UDISE code
                                    </p>
                                </div>

                                <form onSubmit={handleRegisterSubmit} className="login-form">
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="reg-fullname">
                                            <User size={15} />
                                            <span>Full Name</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'full_name' ? 'focused' : ''}`}>
                                            <input
                                                id="reg-fullname"
                                                type="text"
                                                name="full_name"
                                                className="login-input"
                                                placeholder="Your full name"
                                                required
                                                value={registerData.full_name}
                                                onChange={handleRegisterChange}
                                                onFocus={() => setFocusedField('full_name')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                        </div>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="reg-udise">
                                            <ShieldCheck size={15} />
                                            <span>School UDISE Code</span>
                                            <span style={{ color: 'var(--status-rejected)', fontWeight: 700 }}>*</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'school_pseudocode' ? 'focused' : ''}`}>
                                            <input
                                                id="reg-udise"
                                                type="text"
                                                name="school_pseudocode"
                                                className="login-input tabular"
                                                placeholder="e.g., 1003076"
                                                required
                                                value={registerData.school_pseudocode}
                                                onChange={handleRegisterChange}
                                                onFocus={() => setFocusedField('school_pseudocode')}
                                                onBlur={() => setFocusedField(null)}
                                                pattern="[0-9]+"
                                                title="UDISE must be numeric"
                                            />
                                        </div>
                                        <p className="field-hint">This UDISE code will be locked to your proposals.</p>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="reg-username">
                                            <User size={15} />
                                            <span>Username</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'username' ? 'focused' : ''}`}>
                                            <input
                                                id="reg-username"
                                                type="text"
                                                name="username"
                                                className="login-input"
                                                placeholder="Choose a username"
                                                required
                                                value={registerData.username}
                                                onChange={handleRegisterChange}
                                                onFocus={() => setFocusedField('username')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                        </div>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="reg-password">
                                            <Key size={15} />
                                            <span>Password</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'password' ? 'focused' : ''}`}>
                                            <input
                                                id="reg-password"
                                                type={showRegisterPassword ? 'text' : 'password'}
                                                name="password"
                                                className="login-input"
                                                placeholder="Minimum 6 characters"
                                                minLength={6}
                                                required
                                                value={registerData.password}
                                                onChange={handleRegisterChange}
                                                onFocus={() => setFocusedField('password')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                            <button
                                                type="button"
                                                className="password-toggle"
                                                onClick={() => setShowRegisterPassword(!showRegisterPassword)}
                                                aria-label={showRegisterPassword ? 'Hide password' : 'Show password'}
                                                title={showRegisterPassword ? 'Hide password' : 'Show password'}
                                            >
                                                {showRegisterPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                            </button>
                                        </div>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="reg-confirm">
                                            <Key size={15} />
                                            <span>Confirm Password</span>
                                        </label>
                                        <div className={`input-wrapper ${focusedField === 'confirm_password' ? 'focused' : ''}`}>
                                            <input
                                                id="reg-confirm"
                                                type={showRegisterConfirmPassword ? 'text' : 'password'}
                                                name="confirm_password"
                                                className="login-input"
                                                placeholder="Confirm your password"
                                                required
                                                value={registerData.confirm_password}
                                                onChange={handleRegisterChange}
                                                onFocus={() => setFocusedField('confirm_password')}
                                                onBlur={() => setFocusedField(null)}
                                            />
                                            <button
                                                type="button"
                                                className="password-toggle"
                                                onClick={() => setShowRegisterConfirmPassword(!showRegisterConfirmPassword)}
                                                aria-label={showRegisterConfirmPassword ? 'Hide password' : 'Show password'}
                                                title={showRegisterConfirmPassword ? 'Hide password' : 'Show password'}
                                            >
                                                {showRegisterConfirmPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                            </button>
                                        </div>
                                    </div>

                                    {status.error && (
                                        <div className="error-alert" role="alert">
                                            <AlertCircle size={17} style={{ flexShrink: 0 }} />
                                            <span>{status.error}</span>
                                        </div>
                                    )}

                                    <button
                                        type="submit"
                                        className="login-button"
                                        disabled={status.loading}
                                    >
                                        {status.loading ? (
                                            <>
                                                <Loader size={17} className="spinner" />
                                                <span>Creating Account...</span>
                                            </>
                                        ) : (
                                            <>
                                                <span>Create Principal Account</span>
                                                <ArrowRight size={17} />
                                            </>
                                        )}
                                    </button>

                                    <div className="register-footer">
                                        <button
                                            type="button"
                                            className="register-link-btn"
                                            onClick={() => {
                                                setMode('login');
                                                setStatus({ loading: false, error: null });
                                                setRegisterData({
                                                    full_name: '',
                                                    school_pseudocode: '',
                                                    username: '',
                                                    password: '',
                                                    confirm_password: ''
                                                });
                                            }}
                                        >
                                            Back to Sign In
                                        </button>
                                    </div>
                                </form>
                            </>
                        )}
                    </div>

                    <div className="login-footer">
                        <p>Samagra Shiksha AI Underwriting &amp; Infrastructure Compliance Gateway</p>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Login;
