import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  ScanLine,
  RotateCw,
  CheckCircle2,
  Sparkles,
  StopCircle,
  ShieldAlert,
  RefreshCcw,
  Crop,
  QrCode,
  Grid,
  SwitchCamera,
} from 'lucide-react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import { preprocessSheetImage, analyzeAnswerSheet } from '../utils/ocrProcessor';
import { assessImageQuality } from '../utils/cvProcessor';
import SudokuGrid from '../components/SudokuGrid';
import QrScannerModal from '../components/QrScannerModal';

const EMPTY_GRID = Array.from({ length: 9 }, () => Array(9).fill(0));
const FULL_CONF = Array.from({ length: 9 }, () => Array(9).fill(100));

export default function ScanAnswerSheetsPage({ presetScanTarget = null }) {
  const toast = useToast();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const imgRef = useRef(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameras, setCameras] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [qualityReport, setQualityReport] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [rawImageUrl, setRawImageUrl] = useState('');
  const [processedDataUrl, setProcessedDataUrl] = useState('');

  // Image processing controls
  const [rotationDeg, setRotationDeg] = useState(0);
  const [contrastBoost, setContrastBoost] = useState(true);
  const [autoPerspective, setAutoPerspective] = useState(true);
  const [autoDeskew, setAutoDeskew] = useState(true);
  const [showCrop, setShowCrop] = useState(false);
  const [cropMargins, setCropMargins] = useState({ top: 0, bottom: 0, left: 0, right: 0 });
  const [adjustCorners, setAdjustCorners] = useState(false);
  const [manualCorners, setManualCorners] = useState(null);
  const [draggingCornerIdx, setDraggingCornerIdx] = useState(null);
  const previewBoxRef = useRef(null);
  const [cvMeta, setCvMeta] = useState({
    paperDetected: false,
    detectedSkewDeg: 0,
    gridDetected: false,
    gridValid: false,
    gridReason: '',
    gridCorners: null,
    gridBox: null,
    rectifiedGridUrl: '',
  });

  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrMeta, setOcrMeta] = useState(null);

  // Question & Participant metadata
  const [questions, setQuestions] = useState([]);
  const [participants, setParticipants] = useState([]);
  const [questionId, setQuestionId] = useState('');
  const [selectedQuestion, setSelectedQuestion] = useState(null);
  const [registerNumber, setRegisterNumber] = useState('');
  const [participantName, setParticipantName] = useState('');
  const [college, setCollege] = useState('Sri Eshwar College of Engineering');
  const [department, setDepartment] = useState('CSE');
  const [mobileNumber, setMobileNumber] = useState('');
  const [assignmentId, setAssignmentId] = useState('');
  const [existingScanWarning, setExistingScanWarning] = useState(null);
  const [assignmentLocked, setAssignmentLocked] = useState(false);
  const [assignQrOpen, setAssignQrOpen] = useState(false);
  const [assignQrError, setAssignQrError] = useState('');
  const [completionTimeSeconds, setCompletionTimeSeconds] = useState('');
  const [timeReliablyCaptured, setTimeReliablyCaptured] = useState(false);
  const [allowDuplicateOverride, setAllowDuplicateOverride] = useState(false);

  // Grid & confidence state
  const [recognizedGrid, setRecognizedGrid] = useState(EMPTY_GRID);
  const [confidenceGrid, setConfidenceGrid] = useState(FULL_CONF);
  const [cellCropsGrid, setCellCropsGrid] = useState(null);
  const [selectedCell, setSelectedCell] = useState(null);
  const [correctionHistory, setCorrectionHistory] = useState([]);
  const [lowConfThreshold, setLowConfThreshold] = useState(70);
  const [gridVerified, setGridVerified] = useState(false);
  const manualValuesRef = useRef(Array.from({ length: 9 }, () => Array(9).fill(0)));

  // Saved submission & evaluation result
  const [savedSubmission, setSavedSubmission] = useState(null);
  const [evaluationResult, setEvaluationResult] = useState(null);
  const [cellStatusGrid, setCellStatusGrid] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [cameraPerm, setCameraPerm] = useState('unknown');
  const [failedQueue, setFailedQueue] = useState(() => {
    try {
      const saved = localStorage.getItem('thiran_scan_queue');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('thiran_scan_queue', JSON.stringify(failedQueue));
    } catch {}
  }, [failedQueue]);

  useEffect(() => {
    api.get('/questions').then((res) => setQuestions(res.questions || [])).catch(() => {});
    api.get('/participants').then((res) => setParticipants(res.participants || [])).catch(() => {});
    api
      .get('/settings')
      .then((res) => {
        if (res.settings?.lowConfidenceThreshold) {
          setLowConfThreshold(res.settings.lowConfidenceThreshold);
        }
      })
      .catch(() => {});

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'camera' })
        .then((status) => {
          setCameraPerm(status.state);
          status.onchange = () => setCameraPerm(status.state);
        })
        .catch(() => {});
    }

    const handleVisibility = () => {
      if (document.hidden) stopCamera();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', stopCamera);

    const handleCornerPointerMove = (e) => {
    if (draggingCornerIdx === null || !previewBoxRef.current) return;
    const rect = previewBoxRef.current.getBoundingClientRect();
    const nx = Math.min(0.98, Math.max(0.02, (e.clientX - rect.left) / rect.width));
    const ny = Math.min(0.98, Math.max(0.02, (e.clientY - rect.top) / rect.height));
    const base = manualCorners ||
      cvMeta.gridCorners || [
        { x: 0.20, y: 0.20 },
        { x: 0.80, y: 0.20 },
        { x: 0.80, y: 0.80 },
        { x: 0.20, y: 0.80 },
      ];
    const next = base.map((pt, idx) => (idx === draggingCornerIdx ? { x: nx, y: ny } : pt));
    setManualCorners(next);
  };

  const overlayCorners = manualCorners || cvMeta.gridCorners;

  return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', stopCamera);
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (!presetScanTarget) return;
    if (presetScanTarget.questionId) setQuestionId(presetScanTarget.questionId);
    if (presetScanTarget.registerNumber) setRegisterNumber(presetScanTarget.registerNumber);
    if (presetScanTarget.participantName) setParticipantName(presetScanTarget.participantName);
    if (presetScanTarget.college) setCollege(presetScanTarget.college);
    if (presetScanTarget.department) setDepartment(presetScanTarget.department);
    if (presetScanTarget.mobileNumber !== undefined) setMobileNumber(presetScanTarget.mobileNumber || '');
    setAssignmentId(presetScanTarget.assignmentId || '');
    setExistingScanWarning(presetScanTarget.existingSubmission || null);
    if (presetScanTarget.skipRegionAOcr || presetScanTarget.assignmentId) setAssignmentLocked(true);
  }, [presetScanTarget]);

  useEffect(() => {
    const q = questions.find((item) => item.questionId === questionId) || null;
    setSelectedQuestion(q);
    if (q) {
      setRecognizedGrid((prev) =>
        prev.map((row, r) => row.map((v, c) => (q.puzzle[r][c] !== 0 ? q.puzzle[r][c] : v)))
      );
    }
  }, [questionId, questions]);

  const getCropRect = () => {
    const x = cropMargins.left / 100;
    const y = cropMargins.top / 100;
    const w = Math.max(0.2, (100 - cropMargins.left - cropMargins.right) / 100);
    const h = Math.max(0.2, (100 - cropMargins.top - cropMargins.bottom) / 100);
    return { x, y, w, h };
  };

  // Re-render preprocessed preview when controls change
  useEffect(() => {
    if (!rawImageUrl || !imgRef.current || !imgRef.current.complete) return;
    const res = preprocessSheetImage(imgRef.current, {
      rotationDeg,
      contrastBoost,
      crop: getCropRect(),
      autoPerspective,
      autoDeskew,
      manualGridCorners: manualCorners,
    });
    setProcessedDataUrl(res.canvas.toDataURL('image/png'));
    setCvMeta({
      paperDetected: res.paperDetected,
      detectedSkewDeg: res.detectedSkewDeg,
      gridDetected: res.gridDetected,
      gridValid: res.gridValid,
      gridReason: res.gridReason,
      gridCorners: res.gridCorners,
      gridBox: res.gridBox,
      rectifiedGridUrl: res.rectifiedGridCanvas ? res.rectifiedGridCanvas.toDataURL('image/png') : '',
    });
    setQualityReport(assessImageQuality(res.canvas, res));
  }, [rawImageUrl, rotationDeg, contrastBoost, autoPerspective, autoDeskew, cropMargins, manualCorners]);

  const startCamera = async (preferredDeviceId = '') => {
    setCameraError('');
    const isLocalhost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    if (!window.isSecureContext && !isLocalhost) {
      const msg = 'Camera requires an HTTPS connection on mobile browsers. Open this site over HTTPS.';
      setCameraError(msg);
      toast.error(msg);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'Camera API is not supported in this browser.';
      setCameraError(msg);
      toast.error(msg);
      return;
    }

    stopCamera();

    try {
      const videoConstraints = preferredDeviceId
        ? { deviceId: { exact: preferredDeviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } };

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });

      streamRef.current = stream;
      setCameraActive(true);
      setCameraPerm('granted');

      const track = stream.getVideoTracks()[0];
      const usedDeviceId = track?.getSettings?.().deviceId || preferredDeviceId;
      if (usedDeviceId) setActiveDeviceId(usedDeviceId);

      // Enumerate all video cameras for switch button
      if (navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        setCameras(videoInputs);
      }

      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 80);
    } catch (err) {
      let msg = 'Camera error: ' + err.message;
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setCameraPerm('denied');
        msg = 'Camera permission denied. Please allow camera access in browser settings and retry.';
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        msg = 'No camera device found on this device.';
      } else if (err.name === 'NotReadableError') {
        msg = 'Camera is in use by another app. Close other camera apps and retry.';
      } else if (err.name === 'OverconstrainedError') {
        msg = 'Requested camera mode unavailable. Retrying with default camera...';
      }
      setCameraError(msg);
      toast.error(msg);
    }
  };

  const handleSwitchCamera = () => {
    if (cameras.length < 2) return;
    const idx = cameras.findIndex((c) => c.deviceId === activeDeviceId);
    const next = cameras[(idx + 1) % cameras.length];
    startCamera(next.deviceId);
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const loadImageFile = (file) => {
    if (!file || !file.type.startsWith('image/')) {
      toast.error('Please select a valid PNG, JPG, or WEBP image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setRawImageUrl(reader.result);
      setProcessedDataUrl(reader.result);
      setSavedSubmission(null);
      setEvaluationResult(null);
      setCellStatusGrid(null);
      setOcrMeta(null);
      manualValuesRef.current = Array.from({ length: 9 }, () => Array(9).fill(0));
    };
    reader.readAsDataURL(file);
  };

  const captureFrame = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 960;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    setRawImageUrl(dataUrl);
    setProcessedDataUrl(dataUrl);
    setSavedSubmission(null);
    setEvaluationResult(null);
    setCellStatusGrid(null);
    setOcrMeta(null);
    manualValuesRef.current = Array.from({ length: 9 }, () => Array(9).fill(0));
    stopCamera();
    toast.info('Image captured. Review framing, then click Process Image.');
  };

  const handleRetake = () => {
    setRawImageUrl('');
    setProcessedDataUrl('');
    setSavedSubmission(null);
    setEvaluationResult(null);
    setCellStatusGrid(null);
    setOcrMeta(null);
    manualValuesRef.current = Array.from({ length: 9 }, () => Array(9).fill(0));
    setRotationDeg(0);
    setCropMargins({ top: 0, bottom: 0, left: 0, right: 0 });
    startCamera();
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) loadImageFile(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadImageFile(file);
  };

  const countLowConfidence = (grid, conf, puzzle) => {
    let count = 0;
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const isGiven = puzzle?.[r]?.[c] > 0;
        if (!isGiven && conf[r][c] < lowConfThreshold) {
          count++;
        }
      }
    }
    return count;
  };

  const handleRunOCR = async () => {
    if (!imgRef.current) {
      toast.warning('Capture or upload an answer sheet image first.');
      return;
    }
    setOcrBusy(true);
    setGridVerified(false);
    setSavedSubmission(null);
    setEvaluationResult(null);
    setCellStatusGrid(null);

    try {
      const pre = preprocessSheetImage(imgRef.current, {
        rotationDeg,
        contrastBoost,
        crop: getCropRect(),
        autoPerspective,
        autoDeskew,
        manualGridCorners: manualCorners,
      });
      setProcessedDataUrl(pre.canvas.toDataURL('image/png'));
      setCvMeta({
        paperDetected: pre.paperDetected,
        detectedSkewDeg: pre.detectedSkewDeg,
        gridDetected: pre.gridDetected,
        gridValid: pre.gridValid,
        gridReason: pre.gridReason,
        gridCorners: pre.gridCorners,
        gridBox: pre.gridBox,
        rectifiedGridUrl: pre.rectifiedGridCanvas ? pre.rectifiedGridCanvas.toDataURL('image/png') : '',
      });

      if (!pre.gridValid || !pre.rectifiedGridCanvas) {
        toast.error(pre.gridReason || 'Grid alignment failed. Adjust rotation/crop or retake photo.');
        return;
      }

      const skipRegionAOcr = true;
      const result = await analyzeAnswerSheet({
        processedCanvas: pre.canvas,
        rectifiedGridCanvas: pre.rectifiedGridCanvas,
        hLines: pre.hLines,
        vLines: pre.vLines,
        paperDetected: pre.paperDetected,
        gridBox: pre.gridBox,
        gridCorners: pre.gridCorners,
        gridValid: pre.gridValid,
        gridReason: pre.gridReason,
        givenPuzzle: selectedQuestion?.puzzle || null,
        recognizeHandwritingOnline: null,
        participants,
        skipRegionAOcr,
        onProgress: setOcrStatus,
      });

      if (!skipRegionAOcr) {
        if (result.detectedQuestionId) setQuestionId(result.detectedQuestionId);
        setRegisterNumber(result.detectedRegNo || '');
        setParticipantName(result.detectedName || '');
        setCollege(result.detectedCollege || '');
        setDepartment(result.detectedDepartment || '');
        setMobileNumber(result.detectedMobileNumber || '');
      }

      setOcrMeta({
        qrDecoded: result.qrDecoded,
        headerConfidence: result.headerConfidence,
        detectedRound: result.detectedRound,
        uncertainFields: result.uncertainFields || [],
        fieldStatus: result.fieldStatus || {},
        fieldCrops: result.fieldCrops || {},
        fieldDiagnostics: result.fieldDiagnostics || {},
        rawGeminiText: result.rawGeminiText || '',
        rosterSuggestion: result.rosterSuggestion || null,
        regionAEngine: result.regionAEngine,
        regionAModel: result.regionAModel,
        regionBEngine: result.regionBEngine,
        geminiQuotaExhausted: result.geminiQuotaExhausted,
        geminiErrorType: result.geminiErrorType,
        geminiNotice: result.geminiNotice,
      });

      if (result.geminiErrorType === 'model_not_found') {
        toast.error(result.geminiNotice || 'Gemini model configuration error (404). Using Tesseract Fallback.');
      } else if (result.geminiQuotaExhausted) {
        toast.warning(result.geminiNotice || 'Gemini free-tier quota exhausted. Switched to Tesseract Fallback.');
      }

      const mergedGrid = result.recognizedGrid.map((row, r) =>
        row.map((val, c) =>
          manualValuesRef.current[r]?.[c] > 0 ? manualValuesRef.current[r][c] : val
        )
      );
      const mergedConf = result.confidenceGrid.map((row, r) =>
        row.map((conf, c) => (manualValuesRef.current[r]?.[c] > 0 ? 100 : conf))
      );

      setRecognizedGrid(mergedGrid);
      setConfidenceGrid(mergedConf);
      setCellCropsGrid(result.cellCropsGrid || null);
      setCorrectionHistory([]);

      // Auto-select first uncertain non-given cell for visual inspection
      let firstUncertain = null;
      const activePuzzle =
        (questions.find((q) => q.questionId === (result.detectedQuestionId || questionId)) || selectedQuestion)?.puzzle;
      for (let r = 0; r < 9 && !firstUncertain; r++) {
        for (let c = 0; c < 9 && !firstUncertain; c++) {
          const isGiven = activePuzzle?.[r]?.[c] > 0;
          if (!isGiven && mergedConf[r][c] < lowConfThreshold) {
            firstUncertain = { r, c };
          }
        }
      }
      setSelectedCell(firstUncertain);

      const matchedQ =
        questions.find((q) => q.questionId === (result.detectedQuestionId || questionId)) ||
        selectedQuestion;
      const lowCount = countLowConfidence(
        mergedGrid,
        mergedConf,
        matchedQ?.puzzle
      );
      if (lowCount > 0) {
        toast.warning(
          `OCR finished with ${lowCount} uncertain cell(s) highlighted in amber. Verify before evaluating.`
        );
      } else {
        setGridVerified(true);
        toast.success('Image processed & OCR complete. Review details and evaluate.');
      }
    } catch (err) {
      toast.error('Processing failed: ' + err.message);
    } finally {
      setOcrBusy(false);
    }
  };

  const lowConfCount = countLowConfidence(
    recognizedGrid,
    confidenceGrid,
    selectedQuestion?.puzzle
  );

  const handleCellChange = (r, c, val) => {
    const prevVal = recognizedGrid[r][c];
    if (prevVal !== val) {
      setCorrectionHistory((prev) => [...prev, { row: r, col: c, from: prevVal, to: val }]);
    }
    manualValuesRef.current[r][c] = val;
    setRecognizedGrid((prev) =>
      prev.map((row, ri) => (ri === r ? row.map((v, ci) => (ci === c ? val : v)) : row))
    );
    setConfidenceGrid((prev) =>
      prev.map((row, ri) => (ri === r ? row.map((v, ci) => (ci === c ? 100 : v)) : row))
    );
    setGridVerified(false);
  };

  const handleConfirmVerification = () => {
    setConfidenceGrid(FULL_CONF);
    setGridVerified(true);
    toast.success('Recognized grid verified by coordinator.');
  };

  const handleSaveAndEvaluate = async () => {
    if (!questionId || !registerNumber || !participantName) {
      toast.error('Please enter Question ID, Register Number, and Participant Name.');
      return;
    }
    const cleanMobile = String(mobileNumber || '').trim();
    if (cleanMobile && !/^[6-9]\d{9}$/.test(cleanMobile)) {
      toast.error('Mobile Number must be a valid 10-digit Indian mobile number (starting with 6–9).');
      return;
    }
    if (lowConfCount > 0 && !gridVerified) {
      toast.error(
        'Cannot automatically finalize evaluation while low-confidence digits remain unverified.'
      );
      return;
    }

    let submission = savedSubmission;
    setSubmitting(true);
    try {
      let scanImageUrl = submission?.scanImageUrl || '';
      if (processedDataUrl && !submission) {
        const blob = await (await fetch(processedDataUrl)).blob();
        const fd = new FormData();
        fd.append('image', blob, 'answer_sheet.png');
        const upRes = await api.post('/submissions/upload-image', fd);
        scanImageUrl = upRes.scanImageUrl;
      }

      if (submission) {
        const corrRes = await api.put(`/submissions/${submission._id}/correct`, {
          recognizedGrid,
          mobileNumber: cleanMobile,
          completionTimeSeconds: completionTimeSeconds ? Number(completionTimeSeconds) : null,
          timeReliablyCaptured,
          verify: true,
        });
        submission = corrRes.submission;
        setSavedSubmission(submission);
      } else {
        const subRes = await api.post('/submissions', {
          registerNumber,
          participantName,
          college,
          department,
          mobileNumber: cleanMobile,
          questionId,
          assignmentId,
          recognizedGrid,
          confidenceGrid,
          scanImageUrl,
          completionTimeSeconds: completionTimeSeconds ? Number(completionTimeSeconds) : null,
          timeReliablyCaptured,
          allowDuplicateOverride,
        });
        submission = subRes.submission;
        setSavedSubmission(submission);
      }

      const evalRes = await api.post(`/evaluations/evaluate/${submission._id}`, {
        forceFinalize: gridVerified,
        allowReevaluate: Boolean(evaluationResult),
      });

      setEvaluationResult(evalRes.evaluation);
      setCellStatusGrid(evalRes.cellStatusGrid);
      toast.success(
        `Evaluated ${registerNumber}: ${evalRes.evaluation.score} / ${evalRes.evaluation.maxScore} marks`
      );
    } catch (err) {
      toast.error(err.message + ' — Saved to retry queue so no scan data is lost.');
      setFailedQueue((prev) => [
        {
          id: Date.now(),
          savedSubmission: submission,
          registerNumber,
          participantName,
          college,
          department,
          questionId,
          recognizedGrid,
          confidenceGrid,
          processedDataUrl,
          error: err.message,
        },
        ...prev.filter((item) => item.registerNumber !== registerNumber || item.questionId !== questionId),
      ]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoadFromQueue = (item) => {
    setSavedSubmission(item.savedSubmission || null);
    setQuestionId(item.questionId);
    setRegisterNumber(item.registerNumber);
    setParticipantName(item.participantName);
    setCollege(item.college);
    setDepartment(item.department);
    setRecognizedGrid(item.recognizedGrid);
    setConfidenceGrid(item.confidenceGrid);
    if (item.processedDataUrl) {
      setRawImageUrl(item.processedDataUrl);
      setProcessedDataUrl(item.processedDataUrl);
    }
    setFailedQueue((prev) => prev.filter((q) => q.id !== item.id));
    toast.info(`Loaded ${item.registerNumber} (${item.questionId}) for retry.`);
  };

  const handleCornerPointerMove = (e) => {
    if (draggingCornerIdx === null || !previewBoxRef.current) return;
    const rect = previewBoxRef.current.getBoundingClientRect();
    const nx = Math.min(0.98, Math.max(0.02, (e.clientX - rect.left) / rect.width));
    const ny = Math.min(0.98, Math.max(0.02, (e.clientY - rect.top) / rect.height));
    const base = manualCorners ||
      cvMeta.gridCorners || [
        { x: 0.20, y: 0.20 },
        { x: 0.80, y: 0.20 },
        { x: 0.80, y: 0.80 },
        { x: 0.20, y: 0.80 },
      ];
    const next = base.map((pt, idx) => (idx === draggingCornerIdx ? { x: nx, y: ny } : pt));
    setManualCorners(next);
  };

  const overlayCorners = manualCorners || cvMeta.gridCorners;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Camera / Drag-Drop Upload / CV Preprocessing */}
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                1. Capture or Upload Answer Sheet
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Camera permission: <strong className="capitalize">{cameraPerm}</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setAssignQrError('');
                  setAssignQrOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
              >
                <QrCode className="w-3.5 h-3.5" /> Scan Assigned QR
              </button>
              {!cameraActive ? (
                <button
                  onClick={() => startCamera()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  <Camera className="w-3.5 h-3.5" /> Start Camera
                </button>
              ) : (
                <>
                  {cameras.length > 1 && (
                    <button
                      onClick={handleSwitchCamera}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
                      title="Switch between rear and front cameras"
                    >
                      <SwitchCamera className="w-3.5 h-3.5" /> Switch
                    </button>
                  )}
                  <button
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                  >
                    <StopCircle className="w-3.5 h-3.5" /> Stop
                  </button>
                </>
              )}

              {rawImageUrl && !cameraActive && (
                <button
                  onClick={handleRetake}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <RefreshCcw className="w-3.5 h-3.5" /> Retake
                </button>
              )}

              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
                <Upload className="w-3.5 h-3.5" /> Upload
                <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
              </label>
            </div>
          </div>

          {cameraError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {cameraError}
            </div>
          )}

          {cameraActive && (
            <div className="space-y-2">
              <div className="relative w-full rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-black aspect-[3/4] sm:aspect-[4/3] max-h-[65vh]">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-contain"
                />
                <div className="pointer-events-none absolute bottom-2 inset-x-0 flex justify-center">
                  <span className="px-2.5 py-1 rounded-full bg-black/65 text-[10px] font-medium text-cyan-200">
                    Ensure all 4 corners of the sheet are visible anywhere in frame
                  </span>
                </div>
              </div>
              <button
                onClick={captureFrame}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                Capture Answer Sheet
              </button>
            </div>
          )}

          {rawImageUrl && (
            <img
              ref={imgRef}
              src={rawImageUrl}
              alt="Raw"
              className="hidden"
              onLoad={() => {
                if (imgRef.current) {
                  const res = preprocessSheetImage(imgRef.current, {
                    rotationDeg,
                    contrastBoost,
                    crop: getCropRect(),
                    autoPerspective,
                    autoDeskew,
                  });
                  setProcessedDataUrl(res.canvas.toDataURL('image/png'));
                  setCvMeta({
                    paperDetected: res.paperDetected,
                    detectedSkewDeg: res.detectedSkewDeg,
                    gridDetected: res.gridDetected,
                    gridValid: res.gridValid,
                    gridReason: res.gridReason,
                    gridBox: res.gridBox,
                    rectifiedGridUrl: res.rectifiedGridCanvas ? res.rectifiedGridCanvas.toDataURL('image/png') : '',
                  });
                  setQualityReport(assessImageQuality(res.canvas, res));
                }
              }}
            />
          )}

          {processedDataUrl ? (
            <div className="space-y-3">
              <div
                ref={previewBoxRef}
                onPointerMove={handleCornerPointerMove}
                onPointerUp={() => setDraggingCornerIdx(null)}
                onPointerLeave={() => setDraggingCornerIdx(null)}
                className="relative w-full rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-900 select-none touch-none"
              >
                <img
                  src={processedDataUrl}
                  alt="Processed Answer Sheet"
                  className="w-full block object-contain pointer-events-none"
                />
                {overlayCorners && (
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 w-full h-full"
                  >
                    {/* Interpolated 9x9 Grid Overlay (10x10 boundary lines) */}
                    {Array.from({ length: 10 }, (_, k) => {
                      const t = k / 9;
                      const hx1 = overlayCorners[0].x + (overlayCorners[3].x - overlayCorners[0].x) * t;
                      const hy1 = overlayCorners[0].y + (overlayCorners[3].y - overlayCorners[0].y) * t;
                      const hx2 = overlayCorners[1].x + (overlayCorners[2].x - overlayCorners[1].x) * t;
                      const hy2 = overlayCorners[1].y + (overlayCorners[2].y - overlayCorners[1].y) * t;
                      const vx1 = overlayCorners[0].x + (overlayCorners[1].x - overlayCorners[0].x) * t;
                      const vy1 = overlayCorners[0].y + (overlayCorners[1].y - overlayCorners[0].y) * t;
                      const vx2 = overlayCorners[3].x + (overlayCorners[2].x - overlayCorners[3].x) * t;
                      const vy2 = overlayCorners[3].y + (overlayCorners[2].y - overlayCorners[3].y) * t;
                      const strokeColor = cvMeta.gridValid ? '#10b981' : '#f59e0b';
                      const width = k % 3 === 0 ? '0.45' : '0.2';
                      return (
                        <g key={k}>
                          <line x1={hx1 * 100} y1={hy1 * 100} x2={hx2 * 100} y2={hy2 * 100} stroke={strokeColor} strokeWidth={width} strokeOpacity="0.85" />
                          <line x1={vx1 * 100} y1={vy1 * 100} x2={vx2 * 100} y2={vy2 * 100} stroke={strokeColor} strokeWidth={width} strokeOpacity="0.85" />
                        </g>
                      );
                    })}
                    {/* Draggable 4 Corner Handles when Adjust Corners is active */}
                    {adjustCorners &&
                      overlayCorners.map((pt, idx) => (
                        <circle
                          key={idx}
                          cx={pt.x * 100}
                          cy={pt.y * 100}
                          r="2.4"
                          fill="#06b6d4"
                          stroke="#ffffff"
                          strokeWidth="0.6"
                          className="cursor-move"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setDraggingCornerIdx(idx);
                          }}
                        />
                      ))}
                  </svg>
                )}
              </div>

              {/* CV Telemetry Badges */}
              <div className="flex flex-wrap gap-1.5">
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${cvMeta.paperDetected ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                  {cvMeta.paperDetected ? '✓ Paper Rectified' : 'Tight Frame'}
                </span>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${cvMeta.gridDetected ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'}`}>
                  <Grid className="w-3 h-3" /> {cvMeta.gridDetected ? '9×9 Grid Detected' : 'Template Grid'}
                </span>
                {Math.abs(cvMeta.detectedSkewDeg) > 0.2 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-100 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300">
                    Auto-Deskew: {cvMeta.detectedSkewDeg}°
                  </span>
                )}
                {ocrMeta?.qrDecoded && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300">
                    <QrCode className="w-3 h-3" /> QR Verified
                  </span>
                )}
                {qualityReport && (
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${qualityReport.ok ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'}`}>
                    Sharpness: {qualityReport.blurVariance} • Light: {qualityReport.meanLum}
                  </span>
                )}
              </div>

              {qualityReport && qualityReport.warnings.length > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 space-y-0.5">
                  {qualityReport.warnings.map((w, idx) => (
                    <div key={idx}>• {w}</div>
                  ))}
                </div>
              )}

              {/* Rotate, CV & Crop Controls */}
              <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                    <RotateCw className="w-4 h-4 text-slate-500" />
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      Rotate: {rotationDeg}°
                    </span>
                    <input
                      type="range"
                      min={-15}
                      max={15}
                      step={0.5}
                      value={rotationDeg}
                      onChange={(e) => setRotationDeg(Number(e.target.value))}
                      className="flex-1"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!adjustCorners && !manualCorners && !cvMeta.gridCorners) {
                        setManualCorners([
                          { x: 0.20, y: 0.20 },
                          { x: 0.80, y: 0.20 },
                          { x: 0.80, y: 0.80 },
                          { x: 0.20, y: 0.80 },
                        ]);
                      }
                      setAdjustCorners((a) => !a);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium ${
                      adjustCorners
                        ? 'bg-cyan-600 text-white border-cyan-600'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {adjustCorners ? 'Done Corners' : 'Adjust Corners'}
                  </button>
                  {manualCorners && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualCorners(null);
                        setAdjustCorners(false);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Auto-Detect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCrop((s) => !s)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Crop className="w-3.5 h-3.5" /> {showCrop ? 'Hide Crop' : 'Crop'}
                  </button>
                </div>

                <div className="flex flex-wrap gap-4 text-xs text-slate-700 dark:text-slate-300">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPerspective}
                      onChange={(e) => setAutoPerspective(e.target.checked)}
                    />
                    Auto Paper Perspective
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoDeskew}
                      onChange={(e) => setAutoDeskew(e.target.checked)}
                    />
                    Auto Deskew
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={contrastBoost}
                      onChange={(e) => setContrastBoost(e.target.checked)}
                    />
                    Contrast Boost
                  </label>
                </div>

                {showCrop && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px]">
                    {['top', 'bottom', 'left', 'right'].map((edge) => (
                      <label key={edge} className="flex items-center gap-2">
                        <span className="capitalize w-12 text-slate-500">{edge}: {cropMargins[edge]}%</span>
                        <input
                          type="range"
                          min={0}
                          max={30}
                          value={cropMargins[edge]}
                          onChange={(e) =>
                            setCropMargins((prev) => ({ ...prev, [edge]: Number(e.target.value) }))
                          }
                          className="flex-1"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {cvMeta.rectifiedGridUrl && (
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-center gap-3">
                  <img
                    src={cvMeta.rectifiedGridUrl}
                    alt="Rectified 9x9 Grid"
                    className="w-20 h-20 rounded-lg border border-slate-300 dark:border-slate-700 object-contain bg-white shrink-0"
                  />
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                      9×9 Grid Rectified (720×720 • 81 cells)
                    </div>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      All 81 cells (9 rows × 9 columns) will be extracted individually from this straightened grid.
                    </p>
                  </div>
                </div>
              )}

              {!cvMeta.gridValid && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  <strong>Grid Alignment Required:</strong> {cvMeta.gridReason || '9×9 Sudoku grid boundaries (10×10 lines) could not be locked. Adjust rotation/crop or retake.'}
                </div>
              )}

              <button
                onClick={handleRunOCR}
                disabled={ocrBusy || !cvMeta.gridValid}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-700 hover:to-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <ScanLine className="w-4 h-4" />
                {ocrBusy ? ocrStatus || 'Processing Image...' : 'Process Image & Recognize Digits (OCR)'}
              </button>
            </div>
          ) : (
            !cameraActive && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`h-60 rounded-xl border-2 border-dashed flex flex-col items-center justify-center text-center p-6 transition-colors ${
                  dragActive
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30 text-blue-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-400'
                }`}
              >
                <Upload className="w-8 h-8 mb-2 opacity-60" />
                <p className="text-xs font-medium">
                  Drag &amp; drop an answer sheet image here, click <strong>Upload</strong>, or <strong>Start Camera</strong>.
                </p>
              </div>
            )
          )}
        </div>

        {/* Right: Participant Details & Recognized Grid Verification */}
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              2. Verify Details &amp; Recognized Sudoku Grid
            </h3>
            {selectedQuestion && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-cyan-300">
                Round {selectedQuestion.round}
              </span>
            )}
          </div>

          {assignmentLocked && (
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                QR Assignment Linked: <strong>{participantName}</strong> ({registerNumber}) •{' '}
                <strong className="font-mono-code">{questionId}</strong>
                {assignmentId ? ` • Assignment #${String(assignmentId).slice(-6)}` : ''}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 font-semibold">
                Region A OCR Skipped
              </span>
            </div>
          )}

          {existingScanWarning && (
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
              Duplicate scan warning: A submission for this round already exists ({existingScanWarning.questionId}, status: {existingScanWarning.status}). Duplicate submissions are blocked unless override is enabled.
            </div>
          )}

          {ocrMeta?.regionAEngine && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                className={`px-2.5 py-0.5 rounded-full font-medium ${
                  ocrMeta.regionAEngine === 'Gemini'
                    ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                }`}
              >
                Region A: <strong>{ocrMeta.regionAEngine}</strong>
                {ocrMeta.regionAModel ? ` (${ocrMeta.regionAModel})` : ''}
                {ocrMeta.regionAEngine === 'Tesseract Fallback' && ocrMeta.rosterSuggestion ? ' + Roster Match' : ''}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                Region B: <strong>{ocrMeta.regionBEngine}</strong>
              </span>
            </div>
          )}

          {ocrMeta?.geminiNotice && (
            <div
              className={`p-2.5 rounded-xl border text-xs ${
                ocrMeta.geminiErrorType === 'model_not_found'
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
              }`}
            >
              {ocrMeta.geminiNotice}
            </div>
          )}

          {ocrMeta?.rosterSuggestion && (
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300">
                Roster suggestion: <strong>{ocrMeta.rosterSuggestion.name}</strong> ({ocrMeta.rosterSuggestion.registerNumber} • {ocrMeta.rosterSuggestion.college} • {ocrMeta.rosterSuggestion.department})
              </span>
              <button
                type="button"
                onClick={() => {
                  const s = ocrMeta.rosterSuggestion;
                  if (s.registerNumber) setRegisterNumber(s.registerNumber);
                  if (s.name) setParticipantName(s.name);
                  if (s.college) setCollege(s.college);
                  if (s.department) setDepartment(s.department);
                  if (s.mobileNumber) setMobileNumber(s.mobileNumber);
                  setOcrMeta((m) => (m ? { ...m, uncertainFields: [] } : m));
                }}
                className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                Apply Suggestion
              </button>
            </div>
          )}

          {ocrMeta?.fieldCrops && Object.keys(ocrMeta.fieldCrops).length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                ['participantName', 'Name Crop'],
                ['registerNumber', 'Reg No Crop'],
                ['college', 'College Crop'],
                ['department', 'Dept Crop'],
                ['mobileNumber', 'Mobile Crop'],
              ].map(([k, lbl]) =>
                ocrMeta.fieldCrops[k] ? (
                  <div key={k} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                    <div className="flex items-center justify-between text-[10px] text-slate-500 mb-1">
                      <span>{lbl}</span>
                      {ocrMeta.fieldDiagnostics?.[k] && (
                        <span>{ocrMeta.fieldDiagnostics[k].confidence}%</span>
                      )}
                    </div>
                    <img src={ocrMeta.fieldCrops[k]} alt={lbl} className="w-full h-7 object-contain bg-white rounded" />
                  </div>
                ) : null
              )}
            </div>
          )}

          {ocrMeta?.fieldDiagnostics && Object.keys(ocrMeta.fieldDiagnostics).length > 0 && (
            <details className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-2.5 text-[11px]">
              <summary className="cursor-pointer font-semibold text-slate-600 dark:text-slate-300">
                Region A OCR Diagnostics (Raw vs Parsed vs Form State)
              </summary>
              <div className="mt-2 space-y-1 font-mono-code text-[10px] text-slate-600 dark:text-slate-300">
                {[
                  ['participantName', participantName],
                  ['registerNumber', registerNumber],
                  ['college', college],
                  ['department', department],
                  ['mobileNumber', mobileNumber],
                ].map(([key, formVal]) => {
                  const d = ocrMeta.fieldDiagnostics[key] || {};
                  return (
                    <div key={key} className="flex flex-wrap gap-2 border-b border-slate-200/60 dark:border-slate-800 pb-1">
                      <span className="font-bold">{key}:</span>
                      <span>
                        raw=&quot;
                        {key === 'mobileNumber' && import.meta.env.PROD && d.rawValue
                          ? d.rawValue.replace(/\d(?=\d{2})/g, '*')
                          : d.rawValue || ''}
                        &quot;
                      </span>
                      <span>
                        parsed=&quot;
                        {key === 'mobileNumber' && import.meta.env.PROD && d.parsedValue
                          ? d.parsedValue.replace(/\d(?=\d{2})/g, '*')
                          : d.parsedValue || ''}
                        &quot;
                      </span>
                      <span>conf={d.confidence ?? 0}%</span>
                      <span>
                        form=&quot;
                        {key === 'mobileNumber' && import.meta.env.PROD && formVal
                          ? formVal.replace(/\d(?=\d{2})/g, '*')
                          : formVal || ''}
                        &quot;
                      </span>
                      <span>({d.reason || 'n/a'})</span>
                    </div>
                  );
                })}
                {ocrMeta.rawGeminiText && (
                  <div className="pt-1 text-slate-500 break-all">
                    rawGemini:{' '}
                    {import.meta.env.PROD
                      ? ocrMeta.rawGeminiText.replace(/\b[6-9]\d{9}\b/g, (m) => `${m.slice(0, 2)}******${m.slice(-2)}`)
                      : ocrMeta.rawGeminiText}
                  </div>
                )}
              </div>
            </details>
          )}

          {(ocrMeta?.uncertainFields?.length > 0 || (ocrMeta && ocrMeta.headerConfidence < 65)) && (
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
              {ocrMeta?.uncertainFields?.length > 0
                ? `Uncertain or unreadable handwriting in: ${ocrMeta.uncertainFields.join(', ')}. Left blank for manual entry.`
                : `Header OCR confidence is low (${ocrMeta.headerConfidence}%). Please verify participant details manually.`}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Question ID *
              </label>
              <input
                list="question-ids"
                value={questionId}
                onChange={(e) => setQuestionId(e.target.value.toUpperCase())}
                placeholder="THIRAN-R1-001"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-code"
              />
              <datalist id="question-ids">
                {questions.map((q) => (
                  <option key={q.questionId} value={q.questionId} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Register Number *
              </label>
              <input
                value={registerNumber}
                onChange={(e) => {
                  setRegisterNumber(e.target.value.toUpperCase());
                  setOcrMeta((m) => m ? { ...m, uncertainFields: (m.uncertainFields || []).filter((f) => f !== 'registerNumber') } : m);
                }}
                placeholder="23CS001"
                className={`w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900 text-xs font-mono-code ${
                  ocrMeta?.uncertainFields?.includes('registerNumber')
                    ? 'border-amber-400 ring-1 ring-amber-400/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Participant Name *
              </label>
              <input
                value={participantName}
                onChange={(e) => {
                  setParticipantName(e.target.value);
                  setOcrMeta((m) => m ? { ...m, uncertainFields: (m.uncertainFields || []).filter((f) => f !== 'participantName') } : m);
                }}
                placeholder="Full Name"
                className={`w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900 text-xs ${
                  ocrMeta?.uncertainFields?.includes('participantName')
                    ? 'border-amber-400 ring-1 ring-amber-400/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                College
              </label>
              <input
                value={college}
                onChange={(e) => {
                  setCollege(e.target.value);
                  setOcrMeta((m) => m ? { ...m, uncertainFields: (m.uncertainFields || []).filter((f) => f !== 'college') } : m);
                }}
                placeholder="College Name"
                className={`w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900 text-xs ${
                  ocrMeta?.uncertainFields?.includes('college')
                    ? 'border-amber-400 ring-1 ring-amber-400/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Department
              </label>
              <input
                value={department}
                onChange={(e) => {
                  setDepartment(e.target.value);
                  setOcrMeta((m) => m ? { ...m, uncertainFields: (m.uncertainFields || []).filter((f) => f !== 'department') } : m);
                }}
                placeholder="CSE / ECE / IT"
                className={`w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900 text-xs ${
                  ocrMeta?.uncertainFields?.includes('department')
                    ? 'border-amber-400 ring-1 ring-amber-400/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Mobile Number (10-digit Indian)
              </label>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={mobileNumber}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                  setMobileNumber(digits);
                  setOcrMeta((m) => m ? { ...m, uncertainFields: (m.uncertainFields || []).filter((f) => f !== 'mobileNumber') } : m);
                }}
                placeholder="9876543210"
                className={`w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-900 text-xs font-mono-code ${
                  ocrMeta?.uncertainFields?.includes('mobileNumber')
                    ? 'border-amber-400 ring-1 ring-amber-400/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Completion Time (sec, optional)
              </label>
              <input
                type="number"
                min={0}
                value={completionTimeSeconds}
                onChange={(e) => setCompletionTimeSeconds(e.target.value)}
                placeholder="e.g. 640"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>

            <div className="sm:col-span-2 flex flex-wrap gap-4 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={timeReliablyCaptured}
                  onChange={(e) => setTimeReliablyCaptured(e.target.checked)}
                />
                Time reliably captured (use for tie-break)
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowDuplicateOverride}
                  onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                />
                Allow duplicate round override
              </label>
            </div>
          </div>

          {lowConfCount > 0 && !gridVerified && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200">
                <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  <strong>{lowConfCount} uncertain cell(s)</strong> highlighted in amber. Correct them below and confirm before evaluation.
                </span>
              </div>
              <button
                onClick={handleConfirmVerification}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0"
              >
                Confirm &amp; Verify
              </button>
            </div>
          )}

          <div className="flex flex-col items-center py-2">
            <SudokuGrid
              puzzle={selectedQuestion?.puzzle || EMPTY_GRID}
              values={recognizedGrid}
              confidenceGrid={confidenceGrid}
              lowConfidenceThreshold={lowConfThreshold}
              cellStatusGrid={cellStatusGrid}
              editable={true}
              selectedCell={selectedCell}
              onSelectCell={(r, c) => setSelectedCell({ r, c })}
              onChangeCell={handleCellChange}
            />
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              Click any non-clue cell to inspect its cropped image and manually correct digits (1–9 or Blank).
              {correctionHistory.length > 0 && (
                <span className="ml-2 font-semibold text-blue-600 dark:text-cyan-400">
                  ({correctionHistory.length} manual correction{correctionHistory.length === 1 ? '' : 's'})
                </span>
              )}
            </p>
          </div>

          {selectedCell && (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {cellCropsGrid?.[selectedCell.r]?.[selectedCell.c] ? (
                  <img
                    src={cellCropsGrid[selectedCell.r][selectedCell.c]}
                    alt={`Cell R${selectedCell.r + 1}C${selectedCell.c + 1}`}
                    className="w-12 h-12 rounded-lg border border-slate-300 dark:border-slate-600 bg-white object-contain"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-[10px] text-slate-400">
                    No crop
                  </div>
                )}
                <div className="text-xs">
                  <div className="font-bold text-slate-800 dark:text-slate-100">
                    Cell Row {selectedCell.r + 1}, Col {selectedCell.c + 1}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    Recognized:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {recognizedGrid[selectedCell.r][selectedCell.c] || 'Blank'}
                    </strong>{' '}
                    • Confidence:{' '}
                    <strong
                      className={
                        confidenceGrid[selectedCell.r][selectedCell.c] < lowConfThreshold
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }
                    >
                      {confidenceGrid[selectedCell.r][selectedCell.c]}%
                    </strong>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleCellChange(selectedCell.r, selectedCell.c, d)}
                    className={`w-7 h-7 rounded-lg text-xs font-bold border transition-colors ${
                      recognizedGrid[selectedCell.r][selectedCell.c] === d
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleCellChange(selectedCell.r, selectedCell.c, 0)}
                  className={`px-2 h-7 rounded-lg text-[11px] font-semibold border ${
                    recognizedGrid[selectedCell.r][selectedCell.c] === 0
                      ? 'bg-slate-700 text-white border-slate-700'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Blank
                </button>
              </div>
            </div>
          )}

          <button
            onClick={handleSaveAndEvaluate}
            disabled={submitting || (lowConfCount > 0 && !gridVerified)}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4" />
            {submitting
              ? 'Saving & Evaluating...'
              : savedSubmission
                ? 'Save Manual Corrections & Re-Evaluate'
                : 'Save Submission & Evaluate Automatically'}
          </button>
        </div>
      </div>

      {failedQueue.length > 0 && (
        <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 p-4 space-y-2.5">
          <div className="text-xs font-bold text-amber-800 dark:text-amber-200">
            Pending / Failed Scan Queue ({failedQueue.length}) — Preserved for Safe Retry
          </div>
          <div className="space-y-2">
            {failedQueue.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-800 text-xs"
              >
                <div>
                  <span className="font-mono-code font-semibold">{item.registerNumber}</span> •{' '}
                  <span>{item.questionId}</span>{' '}
                  <span className="text-rose-600 dark:text-rose-400">({item.error})</span>
                </div>
                <button
                  onClick={() => handleLoadFromQueue(item)}
                  className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                >
                  Load &amp; Retry
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {evaluationResult && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-emerald-200 dark:border-emerald-800/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Evaluation Complete — {evaluationResult.participantName} ({evaluationResult.registerNumber})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Question {evaluationResult.questionId} • Round {evaluationResult.round} • Status: {evaluationResult.status}
                </p>
              </div>
            </div>
            <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {evaluationResult.score} / {evaluationResult.maxScore}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Total Filled</div>
              <div className="text-xl font-bold mt-1">{evaluationResult.totalFilled} / 81</div>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50">
              <div className="text-xs text-emerald-700 dark:text-emerald-300">Correct Cells</div>
              <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300 mt-1">
                {evaluationResult.correctCells}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50">
              <div className="text-xs text-rose-700 dark:text-rose-300">Incorrect Cells</div>
              <div className="text-xl font-bold text-rose-700 dark:text-rose-300 mt-1">
                {evaluationResult.incorrectCells}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Missing Cells</div>
              <div className="text-xl font-bold mt-1">{evaluationResult.missingCells}</div>
            </div>
          </div>
        </div>
      )}

      <QrScannerModal
        open={assignQrOpen}
        onClose={() => {
          setAssignQrOpen(false);
          setAssignQrError('');
        }}
        errorMessage={assignQrError}
        onDetected={async (qId, _rawText, parsed) => {
          if (parsed?.roundMismatch) {
            setAssignQrError('QR code round metadata does not match the Question ID.');
            return;
          }
          if (!qId) {
            setAssignQrError('Invalid THIRAN QR code. Expected Round 1, 2, or 3 Question ID.');
            return;
          }
          try {
            const expectedRoundParam = presetScanTarget?.round ? `&expectedRound=${presetScanTarget.round}` : '';
            const res = await api.get(
              `/distributions/by-question/${encodeURIComponent(qId)}?requireAssigned=true${expectedRoundParam}`
            );
            setQuestionId(qId);
            setAssignmentId(res.assignment?._id || '');
            setRegisterNumber(res.participant.registerNumber);
            setParticipantName(res.participant.name);
            setCollege(res.participant.college || '');
            setDepartment(res.participant.department || '');
            setMobileNumber(res.participant.mobileNumber || res.participant.phone || '');
            setExistingScanWarning(res.existingSubmission || null);
            setAssignmentLocked(true);
            setAssignQrOpen(false);
            if (res.existingSubmission) {
              toast.warning(
                `Loaded ${res.participant.name} (${qId}). Note: a Round ${res.question.round} submission already exists.`
              );
            } else {
              toast.success(`Loaded assigned participant ${res.participant.name} (${qId}).`);
            }
          } catch (err) {
            setAssignQrError(err.message);
          }
        }}
      />
    </div>
  );
}
