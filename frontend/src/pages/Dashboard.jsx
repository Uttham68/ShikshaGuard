import React, { useEffect, useState } from 'react';
import {
    School,
    FileText,
    CheckCircle,
    Bell,
    AlertTriangle,
    TrendingDown,
    Target,
    TrendingUp,
    ShieldAlert,
    XCircle,
    ChevronRight,
} from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    EmptyState,
    SkeletonKpiGrid,
    SkeletonPanel,
    SkeletonTable,
} from '../components/UiPrimitives';

const Dashboard = () => {
    const userRole = localStorage.getItem('role');
    const [stats, setStats] = useState(null);
    const [alerts, setAlerts] = useState({ alerts: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [issueDrilldown, setIssueDrilldown] = useState({ loading: false, data: null, error: null });

    useEffect(() => {
        const fetchData = async () => {
            try {
                if (userRole === 'principal') {
                    const [profileRes, proposalsRes] = await Promise.all([
                        api.get('/auth/me'),
                        api.get('/my-proposals'),
                    ]);

                    const profile = profileRes.data;
                    const school = profile?.school;
                    const proposals = proposalsRes.data?.proposals || [];

                    let totalRisk = 0;
                    let totalConfidence = 0;
                    let riskCount = 0;
                    let confidenceCount = 0;

                    proposals.forEach((p) => {
                        if (typeof p.risk_score === 'number') {
                            totalRisk += p.risk_score;
                            riskCount++;
                        }
                        if (typeof p.confidence === 'number') {
                            totalConfidence += p.confidence;
                            confidenceCount++;
                        }
                    });

                    const avgRisk = riskCount > 0
                        ? Number((totalRisk / riskCount).toFixed(1))
                        : Number(school?.risk_score ?? 0);
                    const avgConfidence = confidenceCount > 0
                        ? Number((totalConfidence / confidenceCount).toFixed(4))
                        : 0;

                    setStats({
                        summary: {
                            total_schools: school || proposals.length > 0 ? 1 : 0,
                            total_proposals: proposals.length,
                            validated: riskCount,
                        },
                        averages: {
                            risk_score: avgRisk,
                            confidence: avgConfidence,
                        },
                        top_risk_schools: (school || proposals.length > 0) ? [{
                            pseudocode: school?.pseudocode || proposals[0]?.school_pseudocode || 'N/A',
                            school_name: proposals[0]?.school_name || (school?.pseudocode ? `School ${school.pseudocode}` : 'Your School'),
                            risk_score: Number(school?.risk_score ?? proposals[0]?.risk_score ?? 0),
                            ptr: school?.ptr ?? 'N/A',
                        }] : [],
                    });

                    const localAlerts = [];
                    if (school && Number(school.risk_score ?? 0) >= 70) {
                        localAlerts.push({
                            type: 'CRITICAL',
                            code: 'SCHOOL_HIGH_RISK',
                            message: `School ${school.pseudocode} has a high baseline risk score (${Number(school.risk_score).toFixed(1)}).`,
                        });
                    }
                    const flaggedCount = proposals.filter((p) => p.verdict === 'Flag' || p.verdict === 'Reject').length;
                    if (flaggedCount > 0) {
                        localAlerts.push({
                            type: 'WARNING',
                            code: 'PROPOSAL_ATTENTION',
                            message: `${flaggedCount} of your submitted proposal(s) received Flag or Reject verdicts requiring review.`,
                        });
                    }
                    setAlerts({ alerts: localAlerts });
                } else {
                    const [dashboardRes, alertsRes] = await Promise.all([
                        api.get('/dashboard'),
                        api.get('/planning/alerts'),
                    ]);
                    setStats(dashboardRes.data);
                    setAlerts(alertsRes.data || { alerts: [] });
                }
                setError(null);
            } catch (err) {
                setError(err.response?.data?.detail || 'Failed to load dashboard overview.');
                setStats(null);
                setAlerts({ alerts: [] });
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [userRole]);

    const handleIssueClick = async (alert) => {
        if (userRole !== 'admin') return;
        setIssueDrilldown({ loading: true, data: null, error: null });
        try {
            const response = await api.get(`/planning/issue-schools/${encodeURIComponent(alert.code)}`);
            setIssueDrilldown({ loading: false, data: response.data, error: null });
        } catch (err) {
            setIssueDrilldown({
                loading: false,
                data: null,
                error: err.response?.data?.detail || 'Failed to load schools for this issue.',
            });
        }
    };

    if (loading) {
        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow="Command Telemetry"
                    title="Overview"
                    subtitle={
                        userRole === 'principal'
                            ? 'Your school intelligence and performance metrics.'
                            : 'Active intelligence and systemic health metrics.'
                    }
                />
                <SkeletonKpiGrid count={4} />
                <div className="split-grid">
                    <SkeletonPanel height={260} />
                    <SkeletonPanel height={260} />
                </div>
            </div>
        );
    }

    const alertList = alerts?.alerts || [];
    const topRiskSchools = stats?.top_risk_schools || [];
    const avgRisk = Number(stats?.averages?.risk_score ?? 0);

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow={userRole === 'principal' ? 'School Command' : 'Statewide Governance Telemetry'}
                title="Overview"
                subtitle={
                    userRole === 'principal'
                        ? 'Your school infrastructure baseline, proposal verdicts, and compliance alerts.'
                        : 'Live systemic risk telemetry, UDISE+ anomalies, and underwriting metrics.'
                }
                actions={
                    <span className="badge badge-success">
                        <TrendingUp size={12} /> Live UDISE+ Sync
                    </span>
                }
            />

            {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}

            <div className="kpi-grid kpi-grid-4">
                <KpiCard
                    label={userRole === 'principal' ? 'Registered School' : 'Total Institutions'}
                    value={(stats?.summary?.total_schools ?? 0).toLocaleString()}
                    icon={<School size={16} />}
                    meta={
                        <span style={{ color: 'var(--status-approved)', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                            <TrendingUp size={12} /> Synchronized
                        </span>
                    }
                />

                <KpiCard
                    label="Systemic Risk"
                    value={avgRisk.toFixed(1)}
                    tone={avgRisk >= 70 ? 'danger' : avgRisk >= 35 ? 'warning' : 'default'}
                    icon={<Target size={16} />}
                    meta="Average risk index (0–100)"
                />

                <KpiCard
                    label="Proposals"
                    value={(stats?.summary?.total_proposals ?? 0).toLocaleString()}
                    icon={<FileText size={16} />}
                    meta={`${stats?.summary?.validated ?? 0} AI-audited submissions`}
                />

                <KpiCard
                    label="AI Confidence"
                    value={`${(Number(stats?.averages?.confidence ?? 0) * 100).toFixed(1)}%`}
                    tone="success"
                    icon={<CheckCircle size={16} />}
                    meta="Mean validator certainty"
                />
            </div>

            <div className="split-grid">
                <div>
                    <div className="section-header">
                        <div className="section-header-title">
                            <Bell size={18} color="var(--accent-purple)" />
                            <h2>Active Alerts</h2>
                        </div>
                        {alertList.length > 0 && (
                            <span className="badge badge-neutral">{alertList.length} active</span>
                        )}
                    </div>

                    <div className="glass-panel" style={{ overflow: 'hidden' }}>
                        {alertList.length === 0 ? (
                            <EmptyState
                                icon={<ShieldAlert size={24} />}
                                title="No Critical Anomalies"
                                description="All monitored UDISE+ indicators and active submissions are within expected norm bands."
                            />
                        ) : (
                            <div>
                                {alertList.map((alert, i) => (
                                    <button
                                        type="button"
                                        key={alert.code || i}
                                        className="alert-drilldown-row"
                                        onClick={() => handleIssueClick(alert)}
                                        style={{ cursor: userRole === 'admin' ? 'pointer' : 'default' }}
                                    >
                                        <div
                                            className={`kpi-icon-box ${alert.type === 'CRITICAL' ? 'tone-danger' : 'tone-warning'}`}
                                            style={{ marginTop: '2px' }}
                                        >
                                            <AlertTriangle size={16} />
                                        </div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.3rem' }}>
                                                <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-primary)' }}>{alert.code}</span>
                                                <span className={`badge ${alert.type === 'CRITICAL' ? 'badge-danger' : 'badge-warning'}`}>
                                                    {alert.type}
                                                </span>
                                            </div>
                                            <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem', margin: 0, lineHeight: 1.55 }}>
                                                {alert.message}
                                            </p>
                                            {userRole === 'admin' && (
                                                <div style={{ marginTop: '0.45rem', color: 'var(--accent-cyan)', fontSize: '0.75rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                    Inspect affected schools <ChevronRight size={13} />
                                                </div>
                                            )}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {userRole === 'admin' && (issueDrilldown.loading || issueDrilldown.error || issueDrilldown.data) && (
                        <div className="glass-panel issue-drilldown-panel">
                            {issueDrilldown.loading ? (
                                <SkeletonTable rows={3} cols={3} />
                            ) : issueDrilldown.error ? (
                                <StatusBanner
                                    type="error"
                                    message={issueDrilldown.error}
                                    onDismiss={() => setIssueDrilldown({ loading: false, data: null, error: null })}
                                />
                            ) : (
                                <>
                                    <div className="issue-drilldown-header">
                                        <div>
                                            <span className="eyebrow">{issueDrilldown.data.code}</span>
                                            <h3>{issueDrilldown.data.title}</h3>
                                            <p>{issueDrilldown.data.description}</p>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                            <span className="badge badge-warning">{issueDrilldown.data.count} Schools</span>
                                            <button
                                                type="button"
                                                className="icon-button"
                                                aria-label="Close drilldown"
                                                onClick={() => setIssueDrilldown({ loading: false, data: null, error: null })}
                                            >
                                                <XCircle size={17} />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="issue-school-list">
                                        {(issueDrilldown.data.schools || []).length === 0 ? (
                                            <div style={{ padding: '1rem', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                                                No affected schools found.
                                            </div>
                                        ) : (
                                            (issueDrilldown.data.schools || []).map((school) => (
                                                <div className="issue-school-row" key={school.pseudocode}>
                                                    <div className="school-identity">
                                                        <span className="school-identity-name">{school.school_name}</span>
                                                        <span className="school-identity-code">UDISE {school.pseudocode}</span>
                                                    </div>
                                                    <div className="issue-school-meta tabular">
                                                        <span>Risk {school.risk_score}</span>
                                                        <span>PTR {school.ptr}</span>
                                                        <span>{school.school_level}</span>
                                                    </div>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>

                <div>
                    <div className="section-header">
                        <div className="section-header-title">
                            <TrendingDown size={18} color="var(--status-rejected)" />
                            <h2>High Risk Targets</h2>
                        </div>
                        {topRiskSchools.length > 0 && (
                            <span className="badge badge-danger">Priority Watch</span>
                        )}
                    </div>

                    <div className="glass-panel" style={{ overflow: 'hidden' }}>
                        {topRiskSchools.length === 0 ? (
                            <EmptyState
                                icon={<School size={24} />}
                                title="No Risk Targets Listed"
                                description="No elevated-risk institutions were returned in this summary."
                            />
                        ) : (
                            topRiskSchools.map((s, i) => {
                                const score = Number(s.risk_score ?? 0);
                                const widthPct = Math.min(100, Math.max(0, score));
                                const toneColor = score >= 70 ? 'var(--status-rejected)' : score >= 35 ? 'var(--status-flagged)' : 'var(--accent-primary)';
                                return (
                                    <div
                                        key={s.pseudocode || i}
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            gap: '1rem',
                                            padding: '0.95rem 1.25rem',
                                            borderBottom: i === topRiskSchools.length - 1 ? 'none' : '1px solid var(--border-subtle)',
                                        }}
                                    >
                                        <div className="school-identity">
                                            <span className="school-identity-name">{s.school_name || `School ${s.pseudocode}`}</span>
                                            <span className="school-identity-code">UDISE {s.pseudocode}</span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexShrink: 0 }}>
                                            <div className="progress-track" style={{ width: '88px' }}>
                                                <div className="progress-fill" style={{ width: `${widthPct}%`, background: toneColor }} />
                                            </div>
                                            <span className="tabular" style={{ fontWeight: 800, color: toneColor, fontSize: '0.86rem', minWidth: '38px', textAlign: 'right' }}>
                                                {score.toFixed(1)}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Dashboard;
