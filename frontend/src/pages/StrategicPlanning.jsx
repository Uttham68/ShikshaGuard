import React, { useEffect, useState } from 'react';
import { Target, AlertTriangle, Coins, ChevronRight, BarChart3, Info, PieChart } from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    EmptyState,
    SkeletonKpiGrid,
    SkeletonTable,
    SkeletonPanel,
} from '../components/UiPrimitives';

const StrategicPlanning = () => {
    const [gapData, setGapData] = useState(null);
    const [priorityList, setPriorityList] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [expandedSchool, setExpandedSchool] = useState(null);

    useEffect(() => {
        const fetchPlanningData = async () => {
            try {
                const [gapRes, priorityRes] = await Promise.all([
                    api.get('/planning/gap-analysis'),
                    api.get('/planning/prioritize?top_n=15'),
                ]);
                setGapData(gapRes.data);
                setPriorityList(priorityRes.data.top_priority || []);
            } catch (err) {
                setError(err.response?.data?.detail || 'Failed to load predictive planning data.');
            } finally {
                setLoading(false);
            }
        };
        fetchPlanningData();
    }, []);

    if (loading) {
        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow="Resource Optimization"
                    title="Strategic Planning"
                    subtitle="Data-driven resource allocation and statewide infrastructure gap analysis."
                />
                <SkeletonKpiGrid count={3} />
                <div className="split-grid">
                    <SkeletonTable rows={6} cols={4} />
                    <SkeletonPanel height={320} />
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow="Resource Optimization"
                    title="Strategic Planning"
                    subtitle="Data-driven resource allocation and statewide infrastructure gap analysis."
                />
                <StatusBanner type="error" message={error} />
            </div>
        );
    }

    const totalSchools = gapData?.total_schools || 0;
    const totalEstimatedLakhs = ((gapData?.estimated_cost?.total_estimated ?? 0) / 100000).toFixed(1);
    const topGaps = gapData?.top_gaps || [];

    const riskBadgeClass = (level) => {
        if (level === 'High') return 'badge-danger';
        if (level === 'Medium') return 'badge-warning';
        return 'badge-success';
    };

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Statewide Resource Optimization"
                title="Strategic Planning"
                subtitle="Samagra Shiksha Schedule of Rates (SoR) fiscal estimates and prioritized school interventions."
            />

            {gapData && (
                <div className="kpi-grid kpi-grid-3">
                    <KpiCard
                        label="Estimated Fiscal Requirement"
                        value={`₹${totalEstimatedLakhs}L`}
                        tone="success"
                        icon={<Coins size={16} />}
                        meta="Based on Samagra Shiksha SoR norms"
                    />
                    <KpiCard
                        label="Classroom Demand"
                        value={(gapData.demand?.classrooms_needed ?? 0).toLocaleString()}
                        icon={<PieChart size={16} />}
                        meta="Units missing statewide"
                    />
                    <KpiCard
                        label="Critical Sanitation Gaps"
                        value={(gapData.demand?.schools_missing_girls_toilet ?? 0).toLocaleString()}
                        tone="danger"
                        icon={<AlertTriangle size={16} />}
                        meta="Schools lacking girls toilet facilities"
                    />
                </div>
            )}

            <div className="split-grid">
                <div>
                    <div className="section-header">
                        <div className="section-header-title">
                            <Target size={18} color="var(--accent-purple)" />
                            <h2>High Priority Interventions</h2>
                        </div>
                        <span className="badge badge-neutral">Top {priorityList.length}</span>
                    </div>

                    {priorityList.length === 0 ? (
                        <EmptyState
                            icon={<Target size={24} />}
                            title="No Priority Schools Matched"
                            description="No high-priority interventions were returned under the current dataset baseline."
                        />
                    ) : (
                        <div className="data-table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Institution</th>
                                        <th>Level</th>
                                        <th>Urgency</th>
                                        <th>Risk</th>
                                        <th></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {priorityList.map((school) => {
                                        const isExpanded = expandedSchool === school.pseudocode;
                                        const urgencyPct = Math.min(100, Math.max(0, Number(school.urgency_score ?? 0)));
                                        return (
                                            <React.Fragment key={school.pseudocode}>
                                                <tr>
                                                    <td>
                                                        <div className="school-identity">
                                                            <span className="school-identity-name">{school.school_name || `School ${school.pseudocode}`}</span>
                                                            <span className="school-identity-code">UDISE {school.pseudocode}</span>
                                                        </div>
                                                    </td>
                                                    <td style={{ textTransform: 'capitalize' }}>{school.school_level}</td>
                                                    <td>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                                            <div className="progress-track" style={{ width: '64px' }}>
                                                                <div className="progress-fill" style={{ width: `${urgencyPct}%`, background: 'var(--accent-purple)' }} />
                                                            </div>
                                                            <span className="tabular" style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                                                                {school.urgency_score ?? 0}
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <span className={`badge ${riskBadgeClass(school.risk_level)}`}>
                                                            {school.risk_level || 'Low'}
                                                        </span>
                                                    </td>
                                                    <td style={{ textAlign: 'right' }}>
                                                        <button
                                                            type="button"
                                                            className={`row-icon-button ${isExpanded ? 'open' : ''}`}
                                                            onClick={() => setExpandedSchool(isExpanded ? null : school.pseudocode)}
                                                            aria-expanded={isExpanded}
                                                            aria-label={`Show urgency issues for ${school.school_name || school.pseudocode}`}
                                                        >
                                                            <ChevronRight size={14} />
                                                        </button>
                                                    </td>
                                                </tr>
                                                {isExpanded && (
                                                    <tr className="priority-detail-row">
                                                        <td colSpan="5">
                                                            <div className="priority-detail-panel">
                                                                <div>
                                                                    <span className="eyebrow">Urgency Issues To Clear</span>
                                                                    <div className="issue-chip-list">
                                                                        {(school.missing_items?.length ? school.missing_items : ['No missing infrastructure items reported']).map((item) => (
                                                                            <span className="issue-chip" key={item}>{item}</span>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                                <div className="priority-metrics tabular">
                                                                    <span>PTR {school.ptr}</span>
                                                                    <span>{school.ptr_status}</span>
                                                                    <span>{school.students_per_room} students/room</span>
                                                                    <span>Priority {school.priority_score}</span>
                                                                </div>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                            </React.Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>

                <div>
                    <div className="section-header">
                        <div className="section-header-title">
                            <BarChart3 size={18} color="var(--accent-blue)" />
                            <h2>Demand Hierarchy</h2>
                        </div>
                    </div>

                    <div className="glass-panel demand-hierarchy-panel">
                        {topGaps.length === 0 ? (
                            <EmptyState
                                icon={<BarChart3 size={22} />}
                                title="No Infrastructure Gaps"
                                description="No deficit items were reported in the current baseline."
                            />
                        ) : (
                            topGaps.map((gap, i) => {
                                const widthPct = totalSchools > 0
                                    ? Math.min(100, Math.max(0, (Number(gap.schools_affected ?? 0) / totalSchools) * 100))
                                    : 0;
                                return (
                                    <div className="demand-row" key={gap.item}>
                                        <div className="demand-row-header">
                                            <span className="demand-name">{gap.item}</span>
                                            <span className="demand-count tabular">
                                                {gap.schools_affected} Institutions
                                                {gap.units_needed !== undefined ? ` (${gap.units_needed} rooms)` : ''}
                                            </span>
                                        </div>
                                        <div className="demand-track">
                                            <div
                                                className="demand-fill"
                                                style={{
                                                    width: `${widthPct}%`,
                                                    background: i === 0 ? 'var(--accent-primary)' : 'var(--accent-purple)',
                                                }}
                                            />
                                        </div>
                                    </div>
                                );
                            })
                        )}

                        <div
                            style={{
                                marginTop: '0.5rem',
                                padding: '0.9rem 1rem',
                                borderRadius: 'var(--radius)',
                                background: 'var(--accent-primary-soft)',
                                border: '1px solid var(--accent-primary-border)',
                                color: 'var(--text-secondary)',
                                fontSize: '0.78rem',
                                lineHeight: 1.55,
                                display: 'flex',
                                gap: '0.65rem',
                            }}
                        >
                            <Info size={15} color="var(--accent-blue)" style={{ flexShrink: 0, marginTop: '2px' }} />
                            <span>Fiscal estimates are dynamically calibrated using Samagra Shiksha SoR ceilings and RTE priority weights.</span>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default StrategicPlanning;
