import React, { useState } from 'react';
import {
    Search,
    Building,
    AlertTriangle,
    CheckCircle,
    ShieldAlert,
    Zap,
    BookOpen,
    Activity,
    Crosshair,
} from 'lucide-react';
import api from '../api';
import { PageHeader, StatusBanner, EmptyState, SkeletonPanel } from '../components/UiPrimitives';

const FACTOR_MAX = {
    ptr_component: 40,
    infra_component: 20,
    funding_component: 20,
    overcrowding: 15,
    anomaly_component: 15,
    compliance_penalty: 15,
    missing_girls_toilet: 15,
    missing_boys_toilet: 10,
    missing_handwash: 5,
    missing_ramp: 5,
    electricity_missing: 40,
    internet_missing: 15,
    classroom_condition: 20,
    structural_urgency: 25,
};

const MetricRow = ({ title, value, icon, isBoolean = false }) => (
    <div
        style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.82rem 1rem',
            borderBottom: '1px solid var(--border-subtle)',
        }}
    >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <div className="kpi-icon-box" style={{ width: '30px', height: '30px' }}>
                {icon}
            </div>
            <span style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{title}</span>
        </div>
        <div className="tabular">
            {isBoolean ? (
                Number(value) === 1 ? (
                    <span className="badge badge-success">
                        <CheckCircle size={12} /> Compliant
                    </span>
                ) : (
                    <span className="badge badge-danger">
                        <AlertTriangle size={12} /> Missing
                    </span>
                )
            ) : (
                <span style={{ fontWeight: 800, fontSize: '0.96rem', color: 'var(--text-primary)' }}>{value ?? '-'}</span>
            )}
        </div>
    </div>
);

const SchoolProfile = () => {
    const [query, setQuery] = useState('');
    const [schoolData, setSchoolData] = useState(null);
    const [riskData, setRiskData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const runProfileLookup = async (rawQuery) => {
        const trimmed = rawQuery.trim();
        if (!trimmed) return;

        setLoading(true);
        setError(null);

        try {
            const schoolRes = await api.get(`/school/${encodeURIComponent(trimmed)}`);
            const s = schoolRes.data;
            setSchoolData(s);

            const riskRes = await api.post('/risk-score', {
                school_pseudocode: s.pseudocode,
                total_students: s.total_students ?? 0,
                total_tch: Math.max(s.total_tch || 1, 1),
                classrooms_total: Math.max(s.classrooms_total || 1, 1),
                school_level: s.school_level || 'primary',
                has_girls_toilet: s.has_girls_toilet ?? 0,
                has_ramp: s.has_ramp ?? 0,
                has_electricity: s.has_electricity ?? 0,
                has_handwash: s.has_handwash ?? 0,
                has_boundary_wall: s.has_boundary_wall ?? 0,
                infrastructure_gap: s.infrastructure_gap ?? 0,
            });
            setRiskData(riskRes.data);
        } catch (err) {
            setError(err.response?.data?.detail || 'Institution profile not found locally or in remote DB.');
            setSchoolData(null);
            setRiskData(null);
        } finally {
            setLoading(false);
        }
    };

    const handleSearch = (e) => {
        e.preventDefault();
        runProfileLookup(query);
    };

    const getDetectedFlags = (metrics) => {
        if (!metrics) return [];
        const flags = [];
        if (typeof metrics.ptr === 'number' && typeof metrics.ptr_threshold === 'number' && metrics.ptr > metrics.ptr_threshold) {
            flags.push(`Pupil-Teacher Ratio (${metrics.ptr.toFixed(1)}) exceeds norm (${metrics.ptr_threshold})`);
        }
        if (typeof metrics.students_per_classroom === 'number' && metrics.students_per_classroom > 40) {
            flags.push(`Classroom density (${metrics.students_per_classroom.toFixed(1)} students/room) exceeds recommended max (40)`);
        }
        if (typeof metrics.infrastructure_gap === 'number' && metrics.infrastructure_gap > 0) {
            flags.push(`${metrics.infrastructure_gap} mandatory infrastructure item(s) missing`);
        }
        if (typeof metrics.funding_ratio === 'number' && metrics.funding_ratio > 1.2) {
            flags.push(`Funding ratio (${metrics.funding_ratio.toFixed(2)}×) exceeds baseline ceiling`);
        }
        return flags;
    };

    const detectedFlags = getDetectedFlags(riskData?.key_metrics);

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Risk Diagnostics"
                title="Risk Profiler"
                subtitle="Comprehensive UDISE+ structural baseline and automated vulnerability breakdown."
            />

            <div className="section-card" style={{ marginBottom: '1.75rem' }}>
                <form onSubmit={handleSearch} className="filter-bar" style={{ marginBottom: 0 }}>
                    <div className="search-input-wrap">
                        <Search className="search-input-icon" size={17} />
                        <input
                            className="input-field search-input-field tabular"
                            placeholder="Enter school UDISE / pseudocode (e.g. 1003076)"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            aria-label="School UDISE code"
                        />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={loading || !query.trim()}>
                        {loading ? 'Compiling Profile...' : 'Extract Risk Profile'}
                    </button>
                </form>
            </div>

            {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}

            {loading ? (
                <div className="split-grid">
                    <SkeletonPanel height={360} />
                    <SkeletonPanel height={360} />
                </div>
            ) : !schoolData || !riskData ? (
                <EmptyState
                    icon={<ShieldAlert size={24} />}
                    title="Select a School to Audit"
                    description="Lookup any UDISE code to analyze RTE compliance facilities, risk vector weights, and threshold breaches."
                    action={
                        <button
                            type="button"
                            className="btn"
                            onClick={() => {
                                setQuery('1003076');
                                runProfileLookup('1003076');
                            }}
                        >
                            Audit sample UDISE 1003076
                        </button>
                    }
                />
            ) : (
                <div className="animate-fade-in split-grid">
                    {/* Left Col: UDISE Structural Baseline */}
                    <div className="glass-panel" style={{ overflow: 'hidden' }}>
                        <div style={{ padding: '1.35rem 1.5rem', borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-elevated)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                <div className="kpi-icon-box">
                                    <Building size={18} />
                                </div>
                                <div>
                                    <h2 style={{ fontSize: '1.15rem', margin: 0, fontWeight: 800 }}>
                                        {schoolData.school_name || `School ${schoolData.pseudocode}`}
                                    </h2>
                                    <div className="tabular" style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginTop: '2px' }}>
                                        UDISE {schoolData.pseudocode} • {schoolData.school_level || 'primary'}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div>
                            <MetricRow title="Total Students" value={schoolData.total_students ?? 0} icon={<BookOpen size={15} />} />
                            <MetricRow title="Available Staff" value={schoolData.total_tch ?? 0} icon={<BookOpen size={15} />} />
                            <MetricRow title="Student-Teacher Ratio" value={typeof schoolData.ptr === 'number' ? schoolData.ptr.toFixed(1) : '-'} icon={<Activity size={15} />} />
                            <MetricRow title="Classrooms Active" value={schoolData.classrooms_total ?? 0} icon={<Building size={15} />} />
                            <MetricRow title="Girls Toilet Facilities" value={schoolData.has_girls_toilet} icon={<ShieldAlert size={15} />} isBoolean />
                            <MetricRow title="Boys Toilet Facilities" value={schoolData.has_boys_toilet} icon={<ShieldAlert size={15} />} isBoolean />
                            <MetricRow title="Handwash Available" value={schoolData.has_handwash} icon={<Zap size={15} />} isBoolean />
                            <MetricRow title="Ramp Access" value={schoolData.has_ramp} icon={<Crosshair size={15} />} isBoolean />
                            <MetricRow title="Electricity Grid Connected" value={schoolData.has_electricity} icon={<Zap size={15} />} isBoolean />
                        </div>
                    </div>

                    {/* Right Col: Risk Engine Details */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <ShieldAlert size={18} color="var(--status-flagged)" />
                                    <h3>Vulnerability Scoring Engine</h3>
                                </div>
                                <span className={`badge ${(riskData.risk_score ?? 0) >= 70 ? 'badge-danger' : (riskData.risk_score ?? 0) >= 35 ? 'badge-warning' : 'badge-success'}`}>
                                    {(riskData.risk_score ?? 0) >= 70 ? 'High Risk' : (riskData.risk_score ?? 0) >= 35 ? 'Moderate Risk' : 'Low Risk'}
                                </span>
                            </div>

                            <div className="kpi-grid kpi-grid-2" style={{ marginBottom: '1.5rem' }}>
                                <div
                                    className="glass-card"
                                    style={{
                                        textAlign: 'center',
                                        borderColor: (riskData.risk_score ?? 0) >= 70 ? 'var(--status-rejected-border)' : 'var(--border-subtle)',
                                    }}
                                >
                                    <div className="kpi-label" style={{ marginBottom: '0.45rem' }}>Aggregate Risk Score</div>
                                    <div
                                        className="kpi-value tabular"
                                        style={{
                                            fontSize: '2.5rem',
                                            color: (riskData.risk_score ?? 0) >= 70 ? 'var(--status-rejected)' : 'var(--text-primary)',
                                        }}
                                    >
                                        {Number(riskData.risk_score ?? 0).toFixed(1)}
                                    </div>
                                </div>

                                <div className="glass-card" style={{ textAlign: 'center' }}>
                                    <div className="kpi-label" style={{ marginBottom: '0.45rem' }}>Urgency Index</div>
                                    <div className="kpi-value tabular" style={{ fontSize: '2.5rem', color: 'var(--accent-purple)' }}>
                                        {Number(riskData.urgency_score ?? 0).toFixed(1)}
                                    </div>
                                </div>
                            </div>

                            <div style={{ marginBottom: '0.75rem', fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                                Risk Breakdown Vectors
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                                {Object.entries(riskData.breakdown || {}).map(([factor, rawScore]) => {
                                    const score = Number(rawScore ?? 0);
                                    const maxWeight = FACTOR_MAX[factor] || 25;
                                    const widthPct = Math.min(100, Math.max(0, (score / maxWeight) * 100));
                                    return (
                                        <div key={factor}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', marginBottom: '0.3rem' }}>
                                                <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                                                    {factor.replace(/_/g, ' ').toUpperCase()}
                                                </span>
                                                <span className="tabular" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                                                    {score.toFixed(1)} / {maxWeight}
                                                </span>
                                            </div>
                                            <div className="progress-track">
                                                <div
                                                    className="progress-fill"
                                                    style={{
                                                        width: `${widthPct}%`,
                                                        background: widthPct >= 60 ? 'var(--status-rejected)' : 'var(--accent-primary)',
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <Activity size={18} color="var(--status-approved)" />
                                    <h3>Threshold Checks &amp; Baseline Metrics</h3>
                                </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '1.25rem' }}>
                                {detectedFlags.length > 0 ? (
                                    detectedFlags.map((flag) => (
                                        <div key={flag} className="rule-check-item severity-critical" style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                            <AlertTriangle size={16} color="var(--status-rejected)" style={{ flexShrink: 0 }} />
                                            <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{flag}</span>
                                        </div>
                                    ))
                                ) : (
                                    <div className="rule-check-item severity-supporting" style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', color: 'var(--status-approved)', fontWeight: 600 }}>
                                        <CheckCircle size={16} style={{ flexShrink: 0 }} />
                                        <span>No critical localized threshold breaches detected for this UDISE base.</span>
                                    </div>
                                )}
                            </div>

                            <div className="kpi-grid kpi-grid-2" style={{ marginBottom: 0 }}>
                                {Object.entries(riskData.key_metrics || {}).map(([metric, val]) => (
                                    <div key={metric} className="glass-card" style={{ padding: '0.8rem 1rem' }}>
                                        <div className="kpi-label" style={{ fontSize: '0.66rem' }}>{metric.replace(/_/g, ' ')}</div>
                                        <div className="tabular" style={{ fontSize: '0.96rem', fontWeight: 800, marginTop: '0.25rem', color: 'var(--text-primary)' }}>
                                            {metric === 'eligible_grant_norm' ? `₹${Number(val ?? 0).toLocaleString()}` : String(val ?? '-')}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SchoolProfile;
