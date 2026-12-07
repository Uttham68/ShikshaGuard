import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
    Send,
    AlertTriangle,
    CheckCircle,
    BrainCircuit,
    Calculator,
    ShieldCheck,
    ArrowRight,
} from 'lucide-react';
import api from '../api';
import { PageHeader, StatusBanner, SkeletonPanel } from '../components/UiPrimitives';

const DIGITAL_OPTIONS = ['Smart Classroom', 'Computer Lab', 'Tablets/Laptops', 'Internet Connection'];

function createInitialFormState(userSchool) {
    return {
        school_pseudocode: userSchool || '',
        principal_name: localStorage.getItem('full_name') || '',
        school_name: '',
        intervention_type: 'New_Classrooms',
        classrooms_requested: '',
        funding_requested: '',
        proposal_letter: '',
        udise_data_verified: false,
        dynamic_fields: {
            toilet_seats_requested: '',
            has_girls_toilet: false,
            has_boys_toilet: false,
            has_handwash: false,
            has_drinking_water: false,
            water_source_available: 'Yes',
            devices_requested: '',
            digital_type: [],
            teacher_ict_trained: false,
            lab_type: '',
            lab_teacher_trained: false,
            rooms_to_repair: '',
            repair_scope: '',
            structural_urgency: 'medium',
            structural_assessment_done: false,
            construction_type: '',
            land_available: '',
        },
    };
}

function buildDynamicFields(formData) {
    const df = formData.dynamic_fields;
    switch (formData.intervention_type) {
        case 'New_Classrooms':
            return {
                classrooms_requested: Number(formData.classrooms_requested) || 0,
                construction_type: df.construction_type,
                land_available: df.land_available,
            };
        case 'Sanitation':
            return {
                toilet_seats_requested: Number(df.toilet_seats_requested) || 0,
                has_girls_toilet: Boolean(df.has_girls_toilet),
                has_boys_toilet: Boolean(df.has_boys_toilet),
                has_handwash: Boolean(df.has_handwash),
                has_drinking_water: Boolean(df.has_drinking_water),
                water_source_available: df.water_source_available || 'Yes',
            };
        case 'Digital':
            return {
                devices_requested: Number(df.devices_requested) || 0,
                digital_type: Array.isArray(df.digital_type) ? df.digital_type : [],
                teacher_ict_trained: Boolean(df.teacher_ict_trained),
            };
        case 'Lab':
            return {
                lab_type: df.lab_type,
                lab_teacher_trained: Boolean(df.lab_teacher_trained),
            };
        case 'Repairs':
            return {
                rooms_to_repair: Number(df.rooms_to_repair) || 0,
                repair_scope: df.repair_scope,
                structural_urgency: df.structural_urgency || 'medium',
                structural_assessment_done: Boolean(df.structural_assessment_done),
            };
        default:
            return {};
    }
}

function getActiveUnitCount(formData) {
    const df = formData.dynamic_fields;
    switch (formData.intervention_type) {
        case 'New_Classrooms':
            return Number(formData.classrooms_requested) || 0;
        case 'Sanitation':
            return Number(df.toilet_seats_requested) || 0;
        case 'Digital':
            return Number(df.devices_requested) || 0;
        case 'Repairs':
            return Number(df.rooms_to_repair) || 0;
        case 'Lab':
            return df.lab_type ? 1 : 0;
        default:
            return 0;
    }
}

function formatApiError(err) {
    const data = err?.response?.data;
    if (!data) return err?.message || 'Submission failed.';
    if (Array.isArray(data.errors) && data.errors.length > 0) {
        return data.errors.map((e) => `${e.field ? `${e.field}: ` : ''}${e.message}`).join(' | ');
    }
    if (typeof data.detail === 'string') return data.detail;
    return JSON.stringify(data.detail || data);
}

const ProposalForm = () => {
    const userRole = localStorage.getItem('role');
    const userSchool = localStorage.getItem('school_pseudocode');
    const isLockedPrincipal = Boolean(userRole === 'principal' && userSchool);

    const [formData, setFormData] = useState(() => createInitialFormState(userSchool));
    const [status, setStatus] = useState({ loading: false, result: null, error: null });
    const [budgetEstimate, setBudgetEstimate] = useState(null);
    const [budgetLoading, setBudgetLoading] = useState(false);
    const [budgetError, setBudgetError] = useState(null);

    const activeUnits = getActiveUnitCount(formData);
    const serializedDynamicFields = JSON.stringify(buildDynamicFields(formData));

    useEffect(() => {
        if (!formData.intervention_type || activeUnits <= 0) {
            setBudgetEstimate(null);
            setBudgetError(null);
            return;
        }

        let active = true;
        const timeoutId = setTimeout(async () => {
            setBudgetLoading(true);
            setBudgetError(null);
            try {
                const payload = {
                    school_pseudocode: formData.school_pseudocode || undefined,
                    intervention_type: formData.intervention_type,
                    funding_requested: Number(formData.funding_requested) || 0,
                    dynamic_fields: JSON.parse(serializedDynamicFields),
                };
                const response = await api.post('/budget-estimate', payload);
                if (active) {
                    setBudgetEstimate(response.data);
                }
            } catch (err) {
                if (active) {
                    setBudgetEstimate(null);
                    setBudgetError(err.response?.data?.detail || 'Could not calculate budget estimate.');
                }
            } finally {
                if (active) setBudgetLoading(false);
            }
        }, 500);

        return () => {
            active = false;
            clearTimeout(timeoutId);
        };
    }, [
        formData.intervention_type,
        formData.funding_requested,
        formData.school_pseudocode,
        activeUnits,
        serializedDynamicFields,
    ]);

    const handleChange = (e) => {
        const { name, value, type, checked } = e.target;

        if (name.startsWith('dynamic_')) {
            const fieldName = name.replace('dynamic_', '');
            setFormData((prev) => ({
                ...prev,
                dynamic_fields: {
                    ...prev.dynamic_fields,
                    [fieldName]: type === 'checkbox' ? checked : value,
                },
            }));
        } else {
            setFormData((prev) => ({
                ...prev,
                [name]: type === 'checkbox' ? checked : value,
            }));
        }
    };

    const handleDigitalTypeToggle = (option) => {
        setFormData((prev) => {
            const current = prev.dynamic_fields.digital_type || [];
            const next = current.includes(option)
                ? current.filter((item) => item !== option)
                : [...current, option];
            return {
                ...prev,
                dynamic_fields: { ...prev.dynamic_fields, digital_type: next },
            };
        });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setStatus({ loading: true, result: null, error: null });
        try {
            const payload = {
                school_pseudocode: formData.school_pseudocode.trim(),
                principal_name: formData.principal_name.trim(),
                school_name: formData.school_name.trim(),
                intervention_type: formData.intervention_type,
                classrooms_requested:
                    formData.intervention_type === 'New_Classrooms'
                        ? Number(formData.classrooms_requested) || 0
                        : 0,
                funding_requested: Number(formData.funding_requested) || 0,
                proposal_letter: formData.proposal_letter,
                udise_data_verified: Boolean(formData.udise_data_verified),
                dynamic_fields: buildDynamicFields(formData),
            };
            const response = await api.post('/proposal/submit', payload);
            setStatus({ loading: false, result: response.data, error: null });
            setFormData(createInitialFormState(userSchool));
            setBudgetEstimate(null);
        } catch (err) {
            setStatus({ loading: false, result: null, error: formatApiError(err) });
        }
    };

    const expectedCost = budgetEstimate?.recommended ?? budgetEstimate?.total_expected_cost ?? 0;
    const minEstimate = budgetEstimate?.min_estimate ?? Math.round(expectedCost * 0.75);
    const maxEstimate = budgetEstimate?.max_estimate ?? Math.round(expectedCost * 1.35);
    const requestedFunding = Number(formData.funding_requested) || 0;
    const isFraudBlocked = Boolean(budgetEstimate?.cost_anomaly && budgetEstimate?.fraud_flag);

    // Visual scale for Budget Envelope range indicator (0 to maxEstimate * 1.6)
    const scaleCeiling = Math.max(maxEstimate * 1.6, requestedFunding, 1);
    const bandLeftPct = Math.min(100, Math.max(0, (minEstimate / scaleCeiling) * 100));
    const bandWidthPct = Math.min(100 - bandLeftPct, Math.max(4, ((maxEstimate - minEstimate) / scaleCeiling) * 100));
    const askMarkerPct = Math.min(98, Math.max(2, (requestedFunding / scaleCeiling) * 100));

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Samagra Shiksha Grant Filing"
                title="New Proposal"
                subtitle="Submit a structured school infrastructure request for automated SoR benchmarking and AI underwriting."
            />

            <div className="split-grid">
                <div>
                    <form onSubmit={handleSubmit} className="section-card">
                        <div className="split-grid-balanced" style={{ marginBottom: '1.25rem' }}>
                            <div>
                                <label className="input-label" htmlFor="prop-udise">
                                    School Pseudocode (UDISE){' '}
                                    {isLockedPrincipal && (
                                        <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>(Locked)</span>
                                    )}
                                </label>
                                <input
                                    id="prop-udise"
                                    className="input-field tabular"
                                    type="text"
                                    name="school_pseudocode"
                                    required
                                    value={formData.school_pseudocode}
                                    onChange={handleChange}
                                    placeholder="e.g. 1003076"
                                    readOnly={isLockedPrincipal}
                                    disabled={isLockedPrincipal}
                                />
                                {isLockedPrincipal && (
                                    <p className="field-hint">Locked to your registered school UDISE.</p>
                                )}
                            </div>
                            <div>
                                <label className="input-label" htmlFor="prop-school-name">School Name</label>
                                <input
                                    id="prop-school-name"
                                    className="input-field"
                                    type="text"
                                    name="school_name"
                                    required
                                    value={formData.school_name}
                                    onChange={handleChange}
                                    placeholder="Govt High School..."
                                />
                            </div>
                        </div>

                        <div
                            className={formData.intervention_type === 'New_Classrooms' ? 'split-grid-balanced' : undefined}
                            style={{ marginBottom: '1.25rem' }}
                        >
                            <div>
                                <label className="input-label" htmlFor="prop-intervention">Intervention Type</label>
                                <select
                                    id="prop-intervention"
                                    className="input-field"
                                    name="intervention_type"
                                    value={formData.intervention_type}
                                    onChange={handleChange}
                                >
                                    <option value="New_Classrooms">New Classrooms</option>
                                    <option value="Repairs">Repairs</option>
                                    <option value="Sanitation">Sanitation</option>
                                    <option value="Lab">Lab</option>
                                    <option value="Digital">Digital Infrastructure</option>
                                </select>
                            </div>
                            {formData.intervention_type === 'New_Classrooms' && (
                                <div>
                                    <label className="input-label" htmlFor="prop-classrooms">New Classrooms Requested</label>
                                    <input
                                        id="prop-classrooms"
                                        className="input-field tabular"
                                        type="number"
                                        name="classrooms_requested"
                                        value={formData.classrooms_requested}
                                        onChange={handleChange}
                                        min="1"
                                        max="200"
                                        placeholder="e.g. 4"
                                        required
                                    />
                                </div>
                            )}
                        </div>

                        {/* Sanitation-Specific Fields */}
                        {formData.intervention_type === 'Sanitation' && (
                            <div className="spec-section">
                                <h3 className="spec-section-title" style={{ color: 'var(--status-approved)' }}>
                                    Sanitation Items Requested
                                </h3>

                                <div className="split-grid-balanced" style={{ gap: '0.75rem', marginBottom: '1rem' }}>
                                    <label className={`check-card ${formData.dynamic_fields.has_girls_toilet ? 'checked' : ''}`} htmlFor="has_girls_toilet">
                                        <input
                                            type="checkbox"
                                            id="has_girls_toilet"
                                            name="dynamic_has_girls_toilet"
                                            checked={formData.dynamic_fields.has_girls_toilet}
                                            onChange={handleChange}
                                        />
                                        <span>Girls Toilet</span>
                                    </label>
                                    <label className={`check-card ${formData.dynamic_fields.has_boys_toilet ? 'checked' : ''}`} htmlFor="has_boys_toilet">
                                        <input
                                            type="checkbox"
                                            id="has_boys_toilet"
                                            name="dynamic_has_boys_toilet"
                                            checked={formData.dynamic_fields.has_boys_toilet}
                                            onChange={handleChange}
                                        />
                                        <span>Boys Toilet</span>
                                    </label>
                                    <label className={`check-card ${formData.dynamic_fields.has_handwash ? 'checked' : ''}`} htmlFor="has_handwash">
                                        <input
                                            type="checkbox"
                                            id="has_handwash"
                                            name="dynamic_has_handwash"
                                            checked={formData.dynamic_fields.has_handwash}
                                            onChange={handleChange}
                                        />
                                        <span>Handwash Stations</span>
                                    </label>
                                    <label className={`check-card ${formData.dynamic_fields.has_drinking_water ? 'checked' : ''}`} htmlFor="has_drinking_water">
                                        <input
                                            type="checkbox"
                                            id="has_drinking_water"
                                            name="dynamic_has_drinking_water"
                                            checked={formData.dynamic_fields.has_drinking_water}
                                            onChange={handleChange}
                                        />
                                        <span>Drinking Water System</span>
                                    </label>
                                </div>

                                <div className="split-grid-balanced" style={{ gap: '1rem' }}>
                                    <div>
                                        <label className="input-label" htmlFor="toilet-seats">Toilet Seats to Install</label>
                                        <input
                                            id="toilet-seats"
                                            className="input-field tabular"
                                            type="number"
                                            name="dynamic_toilet_seats_requested"
                                            value={formData.dynamic_fields.toilet_seats_requested}
                                            onChange={handleChange}
                                            min="1"
                                            placeholder="e.g. 4"
                                        />
                                        <p className="field-hint">Typically 2–4 seats per toilet block.</p>
                                    </div>
                                    <div>
                                        <label className="input-label" htmlFor="water-source">Water Source Available</label>
                                        <select
                                            id="water-source"
                                            className="input-field"
                                            name="dynamic_water_source_available"
                                            value={formData.dynamic_fields.water_source_available}
                                            onChange={handleChange}
                                        >
                                            <option value="Yes">Yes — Confirmed water connection</option>
                                            <option value="No">No — No water connection yet</option>
                                        </select>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Digital-Specific Fields */}
                        {formData.intervention_type === 'Digital' && (
                            <div className="spec-section">
                                <h3 className="spec-section-title" style={{ color: 'var(--accent-purple)' }}>
                                    Digital Infrastructure Components
                                </h3>

                                <div style={{ marginBottom: '1rem' }}>
                                    <label className="input-label">Select Digital Components</label>
                                    <div className="split-grid-balanced" style={{ gap: '0.65rem' }}>
                                        {DIGITAL_OPTIONS.map((opt) => {
                                            const active = (formData.dynamic_fields.digital_type || []).includes(opt);
                                            return (
                                                <label key={opt} className={`check-card ${active ? 'checked' : ''}`}>
                                                    <input
                                                        type="checkbox"
                                                        checked={active}
                                                        onChange={() => handleDigitalTypeToggle(opt)}
                                                    />
                                                    <span>{opt}</span>
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="split-grid-balanced" style={{ gap: '1rem', alignItems: 'end' }}>
                                    <div>
                                        <label className="input-label" htmlFor="digital-devices">Devices Requested</label>
                                        <input
                                            id="digital-devices"
                                            className="input-field tabular"
                                            type="number"
                                            name="dynamic_devices_requested"
                                            value={formData.dynamic_fields.devices_requested}
                                            onChange={handleChange}
                                            min="1"
                                            placeholder="e.g. 20"
                                        />
                                    </div>
                                    <label className={`check-card ${formData.dynamic_fields.teacher_ict_trained ? 'checked' : ''}`}>
                                        <input
                                            type="checkbox"
                                            name="dynamic_teacher_ict_trained"
                                            checked={formData.dynamic_fields.teacher_ict_trained}
                                            onChange={handleChange}
                                        />
                                        <span>Teachers have ICT training</span>
                                    </label>
                                </div>
                            </div>
                        )}

                        {/* Lab-Specific Fields */}
                        {formData.intervention_type === 'Lab' && (
                            <div className="spec-section">
                                <h3 className="spec-section-title" style={{ color: 'var(--accent-indigo)' }}>
                                    Laboratory Specification
                                </h3>

                                <div style={{ marginBottom: '1rem' }}>
                                    <label className="input-label" htmlFor="lab-type">Lab Type</label>
                                    <select
                                        id="lab-type"
                                        className="input-field"
                                        name="dynamic_lab_type"
                                        value={formData.dynamic_fields.lab_type}
                                        onChange={handleChange}
                                        required
                                    >
                                        <option value="">-- Select Lab Type --</option>
                                        <option value="Science">Science Lab</option>
                                        <option value="Computer">Computer Lab</option>
                                        <option value="Mathematics">Mathematics Lab</option>
                                        <option value="Language">Language Lab</option>
                                        <option value="Geography">Geography Lab</option>
                                    </select>
                                </div>

                                <label className={`check-card ${formData.dynamic_fields.lab_teacher_trained ? 'checked' : ''}`}>
                                    <input
                                        type="checkbox"
                                        name="dynamic_lab_teacher_trained"
                                        checked={formData.dynamic_fields.lab_teacher_trained}
                                        onChange={handleChange}
                                    />
                                    <span>Teachers have relevant lab training</span>
                                </label>
                            </div>
                        )}

                        {/* Repairs-Specific Fields */}
                        {formData.intervention_type === 'Repairs' && (
                            <div className="spec-section">
                                <h3 className="spec-section-title" style={{ color: 'var(--status-flagged)' }}>
                                    Structural Repair Scope
                                </h3>

                                <div className="split-grid-balanced" style={{ gap: '1rem', marginBottom: '1rem' }}>
                                    <div>
                                        <label className="input-label" htmlFor="rooms-repair">Rooms to Repair</label>
                                        <input
                                            id="rooms-repair"
                                            className="input-field tabular"
                                            type="number"
                                            name="dynamic_rooms_to_repair"
                                            value={formData.dynamic_fields.rooms_to_repair}
                                            onChange={handleChange}
                                            min="1"
                                            placeholder="e.g. 4"
                                        />
                                    </div>
                                    <div>
                                        <label className="input-label" htmlFor="repair-urgency">Structural Urgency</label>
                                        <select
                                            id="repair-urgency"
                                            className="input-field"
                                            name="dynamic_structural_urgency"
                                            value={formData.dynamic_fields.structural_urgency}
                                            onChange={handleChange}
                                        >
                                            <option value="low">Low — Routine Maintenance</option>
                                            <option value="medium">Medium — Important</option>
                                            <option value="high">High — Urgent</option>
                                            <option value="critical">Critical — Safety Risk</option>
                                        </select>
                                    </div>
                                </div>

                                <div style={{ marginBottom: '1rem' }}>
                                    <label className="input-label" htmlFor="repair-scope">Repair Scope / Description</label>
                                    <textarea
                                        id="repair-scope"
                                        className="input-field"
                                        name="dynamic_repair_scope"
                                        value={formData.dynamic_fields.repair_scope}
                                        onChange={handleChange}
                                        rows="3"
                                        placeholder="e.g. Roof leakage in main building, classroom wall reinforcement..."
                                    />
                                </div>

                                <label className={`check-card ${formData.dynamic_fields.structural_assessment_done ? 'checked' : ''}`}>
                                    <input
                                        type="checkbox"
                                        name="dynamic_structural_assessment_done"
                                        checked={formData.dynamic_fields.structural_assessment_done}
                                        onChange={handleChange}
                                    />
                                    <span>Civil / structural engineer assessment completed</span>
                                </label>
                            </div>
                        )}

                        {/* New Classrooms-Specific Fields */}
                        {formData.intervention_type === 'New_Classrooms' && (
                            <div className="spec-section">
                                <h3 className="spec-section-title" style={{ color: 'var(--accent-blue)' }}>
                                    Construction Details
                                </h3>

                                <div className="split-grid-balanced" style={{ gap: '1rem' }}>
                                    <div>
                                        <label className="input-label" htmlFor="construction-type">Construction Type</label>
                                        <select
                                            id="construction-type"
                                            className="input-field"
                                            name="dynamic_construction_type"
                                            value={formData.dynamic_fields.construction_type}
                                            onChange={handleChange}
                                            required
                                        >
                                            <option value="">-- Select Type --</option>
                                            <option value="Pucca">Pucca (Permanent)</option>
                                            <option value="Semi-pucca">Semi-pucca</option>
                                            <option value="Prefab">Prefab / Modular</option>
                                        </select>
                                    </div>

                                    <div>
                                        <label className="input-label" htmlFor="land-available">Land Availability</label>
                                        <select
                                            id="land-available"
                                            className="input-field"
                                            name="dynamic_land_available"
                                            value={formData.dynamic_fields.land_available}
                                            onChange={handleChange}
                                            required
                                        >
                                            <option value="">-- Select Status --</option>
                                            <option value="Yes">Land available at school</option>
                                            <option value="No">Land not available</option>
                                        </select>
                                        <p className="field-hint">Construction requires confirmed land availability.</p>
                                    </div>
                                </div>
                            </div>
                        )}

                        <div className="input-group">
                            <label className="input-label" htmlFor="prop-funding">Funding Requested (₹)</label>
                            <input
                                id="prop-funding"
                                className="input-field tabular"
                                type="number"
                                name="funding_requested"
                                value={formData.funding_requested}
                                onChange={handleChange}
                                min="1"
                                placeholder="e.g. 600000"
                                required
                            />
                        </div>

                        <div className="input-group">
                            <label className="input-label" htmlFor="prop-letter">
                                Proposal Letter <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>(Optional — For AI Extraction)</span>
                            </label>
                            <textarea
                                id="prop-letter"
                                className="input-field"
                                name="proposal_letter"
                                rows="4"
                                value={formData.proposal_letter}
                                onChange={handleChange}
                                placeholder="Describe infrastructure need, enrollment pressure, and justification..."
                            />
                        </div>

                        <label
                            htmlFor="udise_verified"
                            className={`check-card ${formData.udise_data_verified ? 'checked' : ''}`}
                            style={{ alignItems: 'flex-start', marginBottom: '1.5rem', padding: '1rem' }}
                        >
                            <input
                                type="checkbox"
                                id="udise_verified"
                                name="udise_data_verified"
                                checked={formData.udise_data_verified}
                                onChange={handleChange}
                                required
                                style={{ marginTop: '3px' }}
                            />
                            <div>
                                <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>UDISE+ Data Verification Attestation</div>
                                <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '0.25rem 0 0', fontWeight: 500 }}>
                                    I confirm that school baseline figures are verified against UDISE+ records. DBT grant release requires compliance verification.
                                </p>
                            </div>
                        </label>

                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                                type="submit"
                                className="btn btn-primary"
                                disabled={status.loading || !formData.udise_data_verified || isFraudBlocked}
                                title={
                                    !formData.udise_data_verified
                                        ? 'Please verify UDISE data to submit'
                                        : isFraudBlocked
                                          ? 'Requested funding severely exceeds budget envelope'
                                          : ''
                                }
                            >
                                {status.loading ? 'Submitting...' : <><Send size={16} /> Submit Proposal</>}
                            </button>
                        </div>
                    </form>

                    {status.error && (
                        <div style={{ marginTop: '1.25rem' }}>
                            <StatusBanner
                                type="error"
                                title="Error Submitting Proposal"
                                message={status.error}
                                onDismiss={() => setStatus((prev) => ({ ...prev, error: null }))}
                            />
                        </div>
                    )}

                    {status.result && (
                        <div className="section-card animate-fade-in" style={{ borderColor: 'var(--status-approved-border)', marginTop: '1.25rem' }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.85rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', color: 'var(--status-approved)' }}>
                                    <CheckCircle size={20} />
                                    <h3 style={{ margin: 0, color: 'var(--status-approved)', fontSize: '1.05rem' }}>Proposal Submitted</h3>
                                </div>
                                <Link to="/proposals" className="btn btn-sm">
                                    View in Proposals <ArrowRight size={14} />
                                </Link>
                            </div>
                            <div style={{ display: 'grid', gap: '0.4rem', fontSize: '0.88rem' }} className="tabular">
                                <div>
                                    <strong>Proposal ID:</strong> #{status.result.proposal_id}
                                </div>
                                <div>
                                    <strong>Status:</strong> <span className="badge badge-neutral">{status.result.status}</span>
                                </div>
                                {status.result.ai_summary && (
                                    <div
                                        style={{
                                            marginTop: '0.75rem',
                                            padding: '0.9rem 1rem',
                                            background: 'var(--bg-elevated)',
                                            border: '1px solid var(--border-subtle)',
                                            borderRadius: 'var(--radius)',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', color: 'var(--accent-purple)', fontWeight: 700, marginBottom: '0.4rem', fontSize: '0.8rem' }}>
                                            <BrainCircuit size={15} /> AI Summary Extract
                                        </div>
                                        <p style={{ margin: 0, color: 'var(--text-secondary)', whiteSpace: 'pre-line', fontSize: '0.84rem' }}>
                                            {status.result.ai_summary}
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* Sticky Predicted Budget Envelope Sidebar */}
                <div>
                    <div className="budget-envelope-card">
                        <div className="section-header" style={{ marginBottom: '1rem' }}>
                            <div className="section-header-title">
                                <Calculator size={18} color="var(--accent-purple)" />
                                <h2>Predicted Budget Envelope</h2>
                            </div>
                            <span className="badge badge-neutral">SoR Live</span>
                        </div>

                        {!budgetEstimate && !budgetLoading && !budgetError && (
                            <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem 0.75rem' }}>
                                <ShieldCheck size={30} style={{ opacity: 0.25, margin: '0 auto 0.75rem', display: 'block' }} />
                                <p style={{ fontSize: '0.85rem', margin: 0 }}>
                                    Enter intervention details and unit count to calibrate the Samagra Shiksha budget envelope.
                                </p>
                            </div>
                        )}

                        {budgetError && !budgetLoading && (
                            <StatusBanner type="error" message={budgetError} onDismiss={() => setBudgetError(null)} />
                        )}

                        {budgetLoading && <SkeletonPanel height={175} />}

                        {budgetEstimate && !budgetLoading && (
                            <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                <div className="glass-card" style={{ padding: '1rem' }}>
                                    <div className="kpi-label" style={{ marginBottom: '0.3rem' }}>Recommended Norm</div>
                                    <div className="kpi-value tabular" style={{ fontSize: '1.65rem' }}>
                                        ₹{expectedCost.toLocaleString()}
                                    </div>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--accent-blue)', marginTop: '0.35rem', lineHeight: 1.45 }}>
                                        {budgetEstimate.reasoning || 'Based on Samagra Shiksha SoR norms.'}
                                    </div>
                                </div>

                                <div className="envelope-range-wrap">
                                    <div className="kpi-label" style={{ marginBottom: '0.4rem' }}>Computed SoR Band</div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }} className="tabular">
                                        <span style={{ fontSize: '0.96rem', fontWeight: 800 }}>₹{minEstimate.toLocaleString()}</span>
                                        <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>to</span>
                                        <span style={{ fontSize: '0.96rem', fontWeight: 800 }}>₹{maxEstimate.toLocaleString()}</span>
                                    </div>

                                    <div className="envelope-track" title="Visual SoR envelope vs requested funding">
                                        <div
                                            className="envelope-band"
                                            style={{ left: `${bandLeftPct}%`, width: `${bandWidthPct}%` }}
                                        />
                                        {requestedFunding > 0 && (
                                            <div
                                                className={`envelope-marker ${
                                                    budgetEstimate.fraud_flag || budgetEstimate.cost_anomaly ? 'over-limit' : ''
                                                }`}
                                                style={{ left: `${askMarkerPct}%` }}
                                            />
                                        )}
                                    </div>
                                    {requestedFunding > 0 && (
                                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }} className="tabular">
                                            Ask marker: ₹{requestedFunding.toLocaleString()}
                                        </div>
                                    )}
                                </div>

                                {requestedFunding > 0 && (
                                    <div
                                        className={`rule-check-item ${
                                            budgetEstimate.fraud_flag || budgetEstimate.cost_anomaly
                                                ? 'severity-critical'
                                                : 'severity-supporting'
                                        }`}
                                    >
                                        <div className="rule-check-meta" style={{ gap: '0.4rem' }}>
                                            {budgetEstimate.fraud_flag || budgetEstimate.cost_anomaly ? (
                                                <AlertTriangle size={13} />
                                            ) : (
                                                <CheckCircle size={13} />
                                            )}
                                            <span>SoR Compliance Check</span>
                                        </div>
                                        <div style={{ fontSize: '0.83rem', color: 'var(--text-primary)' }} className="tabular">
                                            Requested amount (₹{requestedFunding.toLocaleString()}){' '}
                                            {budgetEstimate.fraud_flag
                                                ? 'severely exceeds algorithmic bounds (>2.5× max). Submission is blocked.'
                                                : budgetEstimate.cost_anomaly
                                                  ? 'exceeds the recommended SoR ceiling (>1.5× max). Written justification required.'
                                                  : 'falls cleanly within Samagra Shiksha SoR parameters.'}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ProposalForm;
