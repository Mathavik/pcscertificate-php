import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import html2canvas from 'html2canvas';
import { toJpeg, toPng } from 'html-to-image';
import jsPDF from 'jspdf';
import { getCurrentDate, useCerts, CertificateFields } from './CertificateContext';
import { authHeaders } from '../auth';
import { API_BASE } from '../config';
import toast from 'react-hot-toast';

// Certificate Completion uses its own dedicated editor/page.
// It shares only the saved data slot (index 3) with the CertificateContext.
const PAGE_INDEX = 3;
const PAGE_LABEL = 'CERTIFICATE COMPLETION';
const CERTIFICATE_BACKGROUND = "url('/document/PCS-Certificate-NOV26-RGB.jpeg')";
const COMPLETION_TYPES = ['Internship', 'Course', 'Project'] as const;
const getDefaultCertificateNumber = () => {
  const startYear = new Date().getFullYear();
  const endYear = (startYear + 1) % 100;
  return `PCS-COC-${String(startYear % 100).padStart(2, '0')}-${String(endYear).padStart(2, '0')}/`;
};
const CERT_WIDTH = 1123;
// Badge overlay: centre of the round badge inside PCS-R-Badge.png, and overlay size.
// Move BADGE_CENTER_X / BADGE_CENTER_Y if the text ring is not exactly concentric with the badge.
const BADGE_CENTER_X = '86.5%';
const BADGE_CENTER_Y = '48.5%';
const BADGE_SVG_WIDTH = '17.9%';
const CERT_HEIGHT = 794;
const COMPLETION_OPTIONS_PATTERN = /<!--completionCertificateOptions:([\s\S]*?)-->/;
const DEFAULT_SIGNATURE_IMAGE = '/images/signature.png';

type CompletionOptions = {
  certificateNumber: string;
  completionTypes: string[];
  studentName: string;
  courseTitle: string;
  fromDate: string;
  toDate: string;
  dateOfIssue: string;
  signatureImage: string;
};

const getDefaultCompletionOptions = (): CompletionOptions => ({
  certificateNumber: getDefaultCertificateNumber(),
  completionTypes: [],
  studentName: '',
  courseTitle: '',
  fromDate: getCurrentDate(),
  toDate: getCurrentDate(),
  dateOfIssue: getCurrentDate(),
  signatureImage: DEFAULT_SIGNATURE_IMAGE,
});

const readCompletionOptions = (content: string): CompletionOptions => {
  const marker = content.match(COMPLETION_OPTIONS_PATTERN);
  if (!marker) {
    return getDefaultCompletionOptions();
  }

  try {
    const decoded = decodeURIComponent(marker[1]);
    if (decoded.startsWith('{')) {
      const saved = JSON.parse(decoded) as Partial<CompletionOptions>;
      return {
        ...getDefaultCompletionOptions(),
        ...saved,
        signatureImage: saved.signatureImage || DEFAULT_SIGNATURE_IMAGE,
        completionTypes: Array.isArray(saved.completionTypes)
          ? saved.completionTypes.filter((type) =>
              COMPLETION_TYPES.includes(type as (typeof COMPLETION_TYPES)[number])
            )
          : [],
      };
    }

    const [encodedNumber, encodedTypes = ''] = marker[1].split('|');
    return {
      ...getDefaultCompletionOptions(),
      certificateNumber: decodeURIComponent(encodedNumber).replace(
        /^PCS-COC-\d{2}-\d{2}\//,
        getDefaultCertificateNumber()
      ),
      completionTypes: decodeURIComponent(encodedTypes)
        .split(',')
        .filter((type) => COMPLETION_TYPES.includes(type as (typeof COMPLETION_TYPES)[number])),
    };
  } catch (error) {
    console.error('Unable to read Certificate Completion options:', error);
    return getDefaultCompletionOptions();
  }
};

const writeCompletionOptions = (content: string, options: CompletionOptions) => {
  const cleanContent = content.replace(COMPLETION_OPTIONS_PATTERN, '').trimEnd();
  const marker = `<!--completionCertificateOptions:${encodeURIComponent(JSON.stringify(options))}-->`;
  return cleanContent ? `${cleanContent}\n\n${marker}` : marker;
};

const formatCompletionDate = (date: string) => {
  if (!date) return '';
  const [year, month, day] = date.split('-');
  return year && month && day ? `${day}.${month}.${year}` : date;
};

const formatCompletionDateForInput = (date: string) => {
  if (!date) return '';
  const [year, month, day] = date.split('-');
  return year && month && day ? `${day}.${month}.${year}` : '';
};

const completionInputToIsoDate = (text: string) => {
  const match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;

  const [, day, month, year] = match;
  const date = new Date(`${year}-${month}-${day}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  if (
    date.getFullYear() !== Number(year) ||
    date.getMonth() + 1 !== Number(month) ||
    date.getDate() !== Number(day)
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
};

// Keeps the date typed as dd.mm.yyyy and hard-limits the year to 4 digits.
const maskCompletionDateInput = (raw: string) => {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  const day = digits.slice(0, 2);
  const month = digits.slice(2, 4);
  const year = digits.slice(4, 8);

  if (digits.length <= 2) return day;
  if (digits.length <= 4) return `${day}.${month}`;
  return `${day}.${month}.${year}`;
};

type CompletionDateFieldProps = {
  id: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
};

const CompletionDateField: React.FC<CompletionDateFieldProps> = ({
  id,
  value,
  onChange,
  className = '',
}) => {
  const pickerRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState(() => formatCompletionDateForInput(value));

  useEffect(() => {
    setText(formatCompletionDateForInput(value));
  }, [value]);

  const handleTextChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const masked = maskCompletionDateInput(event.target.value);
    setText(masked);

    if (masked.length === 0) {
      onChange('');
      return;
    }
    if (masked.length === 10) {
      const isoDate = completionInputToIsoDate(masked);
      if (isoDate) onChange(isoDate);
    }
  };

  const handleBlur = () => {
    const isoDate = text.length === 10 ? completionInputToIsoDate(text) : null;
    if (!isoDate) {
      if (text.length > 0) {
        toast.error('Enter a valid date as dd.mm.yyyy (year must be 4 digits).');
      }
      setText(formatCompletionDateForInput(value));
    }
  };

  const openPicker = () => {
    const picker = pickerRef.current as
      | (HTMLInputElement & { showPicker?: () => void })
      | null;
    try {
      picker?.showPicker?.();
    } catch {
      picker?.focus();
    }
  };

  return (
    <div className={`relative ${className}`}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="dd.mm.yyyy"
        maxLength={10}
        value={text}
        onChange={handleTextChange}
        onBlur={handleBlur}
        className="w-full rounded border bg-white px-3 py-2 pr-9 text-sm"
        required
      />
      <button
        type="button"
        onClick={openPicker}
        title="Choose a date"
        aria-label="Choose a date"
        className="absolute inset-y-0 right-1 my-auto flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:bg-slate-100"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path
            d="M7 2v3M17 2v3M3.5 9h17M5 5h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 21H5a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 5 5Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <input
        ref={pickerRef}
        type="date"
        min="1900-01-01"
        max="9999-12-31"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setText(formatCompletionDateForInput(event.target.value));
        }}
        className="pointer-events-none absolute bottom-0 right-0 h-7 w-7 opacity-0"
        tabIndex={-1}
        aria-hidden="true"
      />
    </div>
  );
};

const CompletionCertificate: React.FC = () => {
  const location = useLocation();
  const {
    pagesData,
    pendingScrollRef,
    handleChange,
  } = useCerts();

  const pageRef = useRef<HTMLElement | null>(null);
  const previewWrapRef = useRef<HTMLDivElement | null>(null);
  const loadedCompletionLocationKey = useRef<string | null>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const [editMode, setEditMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const index = PAGE_INDEX;
  const page = pagesData[index];
  const completionOptions = readCompletionOptions(page?.certificateContent || '');
  const [previewCompletionTypes, setPreviewCompletionTypes] = useState<string[]>(
    () => completionOptions.completionTypes
  );
  const [previewCertificateNumber, setPreviewCertificateNumber] = useState(
    () => completionOptions.certificateNumber
  );
  const [previewDetails, setPreviewDetails] = useState(() => completionOptions);
  const [loadedCompletionId, setLoadedCompletionId] = useState<number | null>(null);
  const certificateNumberPrefix = getDefaultCertificateNumber();
  const certificateNumberSuffix = completionOptions.certificateNumber.replace(
    certificateNumberPrefix,
    ''
  );

  const updateCompletionOptions = (options: CompletionOptions) => {
    handleChange(index, 'certificateContent', writeCompletionOptions(page.certificateContent, options));
  };

  const updateCompletionField = <K extends keyof CompletionOptions>(
    key: K,
    value: CompletionOptions[K]
  ) => {
    const updatedOptions = { ...completionOptions, [key]: value };
    updateCompletionOptions(updatedOptions);
    setPreviewDetails(updatedOptions);
  };

  useEffect(() => {
    const loadedCertificate = (location.state as {
      completionCertificate?: {
        id: number;
        serialNumber: string;
        completionType: string;
        studentName: string;
        courseTitle: string;
        fromDate: string | null;
        toDate: string | null;
        dateOfIssue: string | null;
        signatureImage: string | null;
      };
    } | null)?.completionCertificate;

    if (!loadedCertificate || !page || loadedCompletionLocationKey.current === location.key) return;
    loadedCompletionLocationKey.current = location.key;

    const loadedOptions: CompletionOptions = {
      certificateNumber: loadedCertificate.serialNumber,
      completionTypes: loadedCertificate.completionType
        .split(',')
        .map((type) => type.trim())
        .filter((type) =>
          COMPLETION_TYPES.includes(type as (typeof COMPLETION_TYPES)[number])
        ),
      studentName: loadedCertificate.studentName,
      courseTitle: loadedCertificate.courseTitle,
      fromDate: loadedCertificate.fromDate || '',
      toDate: loadedCertificate.toDate || '',
      dateOfIssue: loadedCertificate.dateOfIssue || '',
      signatureImage: loadedCertificate.signatureImage || DEFAULT_SIGNATURE_IMAGE,
    };

    setLoadedCompletionId(loadedCertificate.id);
    setEditMode(true);
    setPreviewCompletionTypes(loadedOptions.completionTypes);
    setPreviewCertificateNumber(loadedOptions.certificateNumber);
    setPreviewDetails(loadedOptions);
    handleChange(
      index,
      'certificateContent',
      writeCompletionOptions(page.certificateContent, loadedOptions)
    );
  }, [handleChange, index, location.key, location.state, page]);

  const saveCompletionCertificate = async () => {
    if (completionOptions.completionTypes.length === 0) {
      toast.error('Please select Internship, Course, or Project before saving.');
      return false;
    }
    if (
      !completionOptions.studentName.trim() ||
      !completionOptions.courseTitle.trim() ||
      !completionOptions.fromDate ||
      !completionOptions.toDate ||
      !completionOptions.dateOfIssue
    ) {
      toast.error('Please complete the student, course, and date fields before saving.');
      return false;
    }
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(completionOptions.fromDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(completionOptions.toDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(completionOptions.dateOfIssue)
    ) {
      toast.error('Please enter dates with a 4-digit year (e.g. 03.12.2026).');
      return false;
    }

    const payload = {
      serialNumber: `${certificateNumberPrefix}${certificateNumberSuffix}`.trim(),
      completionType: completionOptions.completionTypes,
      certificateTitle: page.certificateTitle.trim().replace(/\s+/g, ' ').toUpperCase(),
      studentName: completionOptions.studentName.trim(),
      courseTitle: completionOptions.courseTitle.trim(),
      fromDate: completionOptions.fromDate,
      toDate: completionOptions.toDate,
      dateOfIssue: completionOptions.dateOfIssue,
      signatureImage: completionOptions.signatureImage,
    };

    try {
      setIsSaving(true);
      const isUpdating = loadedCompletionId !== null;
      const response = await fetch(
        `${API_BASE}/completion_certificates.php${isUpdating ? `?id=${loadedCompletionId}` : ''}`,
        {
        method: isUpdating ? 'PUT' : 'POST',
        headers: authHeaders(),
        body: JSON.stringify(payload),
        }
      );
      const saved = await response.json();
      if (!response.ok) {
        throw new Error(saved.message || 'Unable to save completion certificate.');
      }

      setPreviewCompletionTypes(completionOptions.completionTypes);
      setPreviewCertificateNumber(payload.serialNumber);
      setPreviewDetails(completionOptions);
      if (isUpdating) {
        setLoadedCompletionId(null);
        updateCompletionOptions(getDefaultCompletionOptions());
        toast.success('Completion Certificate Updated!');
      } else {
        updateCompletionOptions(getDefaultCompletionOptions());
        toast.success('Completion Certificate Saved!');
      }
      return true;
    } catch (error) {
      console.error('Unable to save Certificate Completion:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to save completion certificate.');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    if (pendingScrollRef.current === index && pageRef.current) {
      const element = pageRef.current;
      setTimeout(() => {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
      pendingScrollRef.current = null;
    }
  }, [index, pendingScrollRef]);

  // Fit the 1123px certificate into the available width (preview only, PDF stays full size)
  const hasPage = Boolean(page);
  useEffect(() => {
    const wrapper = previewWrapRef.current;
    if (!wrapper) return;
    const updateScale = () => {
      const available = wrapper.clientWidth;
      if (available > 0) {
        setPreviewScale(Math.min(1, available / CERT_WIDTH));
      }
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(wrapper);
    window.addEventListener('resize', updateScale);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [hasPage]);

  const buildPdfFileName = () => `${PAGE_LABEL}.pdf`;

  // Waits until fonts and every <img> inside the certificate are fully loaded,
  // so the capture never happens with half-loaded assets.
  const waitForAssets = async (element: HTMLElement) => {
    try {
      if ((document as any).fonts?.ready) {
        await (document as any).fonts.ready;
      }
    } catch {
      /* ignore */
    }
    const images = Array.from(element.querySelectorAll('img'));
    await Promise.all(
      images.map((img) =>
        img.complete && img.naturalWidth > 0
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.onload = () => resolve();
              img.onerror = () => resolve();
            })
      )
    );
  };

  // Primary method: html-to-image uses the browser's own renderer (SVG foreignObject),
  // so the PDF looks exactly like the preview (object-fit, transforms, fonts, spacing).
  const captureWithHtmlToImage = async (element: HTMLElement) => {
    const options = {
      width: CERT_WIDTH,
      height: CERT_HEIGHT,
      canvasWidth: CERT_WIDTH,
      canvasHeight: CERT_HEIGHT,
      pixelRatio: 2,
      cacheBust: true,
      backgroundColor: '#ffffff',
      style: {
        boxShadow: 'none',
        margin: '0',
        transform: 'none',
        border: '1px solid transparent', // keep same box size, hide the grey border
      },
    };
    // Warm-up render: makes sure fonts / background image / <img> are embedded.
    await toPng(element, options);
    return toJpeg(element, { ...options, quality: 0.95 });
  };

  // Fallback method: html2canvas
  const captureWithHtml2Canvas = async (element: HTMLElement) => {
    const canvas = await html2canvas(element, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      width: CERT_WIDTH,
      height: CERT_HEIGHT,
      windowWidth: CERT_WIDTH,
      windowHeight: CERT_HEIGHT,
      scrollX: 0,
      scrollY: -window.scrollY,
      onclone: (doc) => {
        const cloned = doc.querySelector('[data-certificate-root="true"]') as HTMLElement | null;
        doc.querySelectorAll('[data-gradient-text="true"]').forEach((node) => {
          const el = node as HTMLElement;
          el.style.backgroundImage = 'none';
          el.style.webkitTextFillColor = '#7a206c';
          el.style.color = '#7a206c';
        });
        doc.querySelectorAll('[data-preview-scale="true"]').forEach((node) => {
          const el = node as HTMLElement;
          el.style.transform = 'none';
          el.style.width = `${CERT_WIDTH}px`;
          el.style.height = `${CERT_HEIGHT}px`;
        });
        if (cloned) {
          cloned.style.boxShadow = 'none';
          cloned.style.width = `${CERT_WIDTH}px`;
          cloned.style.height = `${CERT_HEIGHT}px`;
        }
      },
    });
    return canvas.toDataURL('image/jpeg', 0.95);
  };

  const downloadPDF = async () => {
    const element = pageRef.current;
    if (!element) return;

    try {
      await waitForAssets(element);

      let imgData: string;
      try {
        imgData = await captureWithHtmlToImage(element);
      } catch (primaryError) {
        console.warn('html-to-image failed, falling back to html2canvas:', primaryError);
        imgData = await captureWithHtml2Canvas(element);
      }

      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });

      // 1123 x 794 px is the A4 landscape ratio, so the image fills the whole page.
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      pdf.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
      pdf.save(buildPdfFileName());
    } catch (error) {
      console.error('Error generating Certificate Completion PDF:', error);
      toast.error('Unable to generate Certificate Completion PDF.');
    }
  };

  const Watermark = () => (
    <img
      src="/document/PNG/PCS-Icon-Watermark.png"
      alt=""
      aria-hidden="true"
      style={{
        position: 'absolute',
        top: '56%',
        left: '45%',
        width: '35%',
        transform: 'translate(-50%, -50%)',
        pointerEvents: 'none',
        userSelect: 'none',
        zIndex: 1,
      }}
    />
  );

  const renderInputs = (p: CertificateFields) => (
    <div className="w-full min-w-0 space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4 h-fit sticky top-10">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-blue-900 uppercase tracking-wider">✏️ EDIT {p.certificateTitle}</h3>
          <p className="text-[10px] text-slate-500 mt-1">Each save creates a new completion certificate record</p>
        </div>
        <button
          type="button"
          disabled={isSaving}
          onClick={async () => {
            if (!editMode) {
              setEditMode(true);
              return;
            }
            const ok = await saveCompletionCertificate();
            if (ok) {
              setEditMode(false);
            }
          }}
          className="shrink-0 rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          {isSaving ? 'Saving...' : editMode ? '💾 Save' : '✏️ Edit'}
        </button>
      </div>

      <fieldset className="mt-4 space-y-4 border-0 p-0 m-0" disabled={!editMode}>
        <div>
          <label htmlFor="completion-certificate-number" className="block text-[10px] font-bold uppercase">
            Certificate No
          </label>
          <div className="mt-1 flex w-full items-center rounded border bg-white text-sm">
            <span className="border-r bg-slate-100 px-2 py-2 text-slate-700">
              {certificateNumberPrefix}
            </span>
            <input
              id="completion-certificate-number"
              aria-label="Certificate number suffix"
              value={certificateNumberSuffix}
              onChange={(e) => {
                const certificateNumber = `${certificateNumberPrefix}${e.target.value}`;
                setPreviewCertificateNumber(certificateNumber);
                updateCompletionOptions({ ...completionOptions, certificateNumber });
              }}
              className="min-w-0 flex-1 px-3 py-2 outline-none"
            />
          </div>
        </div>

        <div>
          <label htmlFor="completion-student-name" className="block text-[10px] font-bold uppercase">
            Student Name
          </label>
          <input
            id="completion-student-name"
            value={completionOptions.studentName}
            onChange={(e) => updateCompletionField('studentName', e.target.value)}
            className="mt-1 w-full rounded border bg-white px-3 py-2 text-sm"
            required
          />
        </div>

        <div>
          <span className="block text-[10px] font-bold uppercase">Internship / Course / Project</span>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {COMPLETION_TYPES.map((type) => (
              <label key={type} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={completionOptions.completionTypes.includes(type)}
                  onChange={(e) => {
                    const completionTypes = e.target.checked
                      ? [...completionOptions.completionTypes, type]
                      : completionOptions.completionTypes.filter((selectedType) => selectedType !== type);
                    setPreviewCompletionTypes(completionTypes);
                    updateCompletionOptions({ ...completionOptions, completionTypes });
                  }}
                  className="h-4 w-4"
                />
                {type}
              </label>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="completion-course-title" className="block text-[10px] font-bold uppercase">
            Course Title ( Internship / Course / Project )
          </label>
          <input
            id="completion-course-title"
            value={completionOptions.courseTitle}
            onChange={(e) => updateCompletionField('courseTitle', e.target.value)}
            className="mt-1 w-full rounded border bg-white px-3 py-2 text-sm"
            required
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="completion-from-date" className="block text-[10px] font-bold uppercase">
              From
            </label>
            <CompletionDateField
              id="completion-from-date"
              value={completionOptions.fromDate}
              onChange={(value) => updateCompletionField('fromDate', value)}
              className="mt-1"
            />
          </div>
          <div>
            <label htmlFor="completion-to-date" className="block text-[10px] font-bold uppercase">
              To
            </label>
            <CompletionDateField
              id="completion-to-date"
              value={completionOptions.toDate}
              onChange={(value) => updateCompletionField('toDate', value)}
              className="mt-1"
            />
          </div>
        </div>

        <div>
          <label htmlFor="completion-date-of-issue" className="block text-[10px] font-bold uppercase">
            Date Of Issue
          </label>
          <CompletionDateField
            id="completion-date-of-issue"
            value={completionOptions.dateOfIssue}
            onChange={(value) => updateCompletionField('dateOfIssue', value)}
            className="mt-1"
          />
        </div>
        {/* 
        <div>
          <label htmlFor="completion-signature-image" className="block text-[10px] font-bold uppercase">
            Signature Image
          </label>
          <input
            id="completion-signature-image"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
                toast.error('Please select a PNG, JPEG, or WEBP image for the signature.');
                e.target.value = '';
                return;
              }
              if (file.size > 2 * 1024 * 1024) {
                toast.error('The signature image must be 2 MB or smaller.');
                e.target.value = '';
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result !== 'string') {
                  toast.error('Unable to read the signature image.');
                  return;
                }
                updateCompletionField('signatureImage', reader.result);
              };
              reader.onerror = () => toast.error('Unable to read the signature image.');
              reader.readAsDataURL(file);
            }}
            className="mt-1 w-full text-xs"
          />
          {completionOptions.signatureImage && (
            <div className="mt-2 flex items-center gap-2">
              <img
                src={completionOptions.signatureImage}
                alt="Selected signature"
                className="h-10 max-w-24 object-contain"
              />
              <span className="text-xs text-slate-600">
                {completionOptions.signatureImage === DEFAULT_SIGNATURE_IMAGE
                  ? 'signature.png selected'
                  : 'Custom signature selected'}
              </span>
            </div>
          )}
        </div> */}
      </fieldset>
    </div>
  );

  if (!page) return null;

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-10">
      <div className="mx-auto max-w-[1700px]">
        <div className="flex flex-col gap-12">
          <div className="grid gap-6 lg:grid-cols-[minmax(260px,300px)_minmax(0,1fr)] pb-8">
            {renderInputs(page)}
            <div className="flex min-w-0 flex-col items-center gap-4">
              <div className="w-full flex justify-end py-2">
                <button
                  onClick={downloadPDF}
                  className="bg-blue-900 text-white text-xs px-4 py-2 rounded-full shadow-md hover:bg-blue-800 transition-all"
                >
                  ⬇ Download PDF
                </button>
              </div>
              <span className="bg-blue-900 text-white px-4 py-1 rounded-full text-xs font-bold">{PAGE_LABEL}</span>
              <div ref={previewWrapRef} className="w-full min-w-0">
                <div
                  style={{
                    width: `${CERT_WIDTH * previewScale}px`,
                    height: `${CERT_HEIGHT * previewScale}px`,
                    margin: '0 auto',
                    position: 'relative',
                  }}
                >
                <div
                  data-preview-scale="true"
                  style={{
                    width: `${CERT_WIDTH}px`,
                    height: `${CERT_HEIGHT}px`,
                    transform: `scale(${previewScale})`,
                    transformOrigin: 'top left',
                  }}
                >
                  <section
                    ref={pageRef}
                    data-certificate-root="true"
                    className="relative border border-slate-300 shadow-2xl bg-white flex flex-col"
                    style={{
                      width: `${CERT_WIDTH}px`,
                      height: `${CERT_HEIGHT}px`,
                      backgroundImage: CERTIFICATE_BACKGROUND,
                      backgroundSize: '100% 100%',
                      backgroundPosition: 'center',
                      backgroundRepeat: 'no-repeat',
                      fontFamily: "'Times New Roman', serif",
                      padding: '115px 125px 75px 125px',
                    }}
                  >
                    <Watermark />
                    <img
                      src="/document/PNG/PCS-Logo-WT.png"
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '1.5%',
                        left: '69%',
                        width: '28%',
                        height: '14%',
                        objectFit: 'contain',
                        pointerEvents: 'none',
                        zIndex: 2,
                      }}
                    />
                    <div
                      className="absolute z-[3] whitespace-nowrap text-right text-white"
                      style={{
                        top: '13.5%',
                        left: '80%',
                        width: '17%',
                        fontFamily: 'Arial, sans-serif',
                        fontSize: '15px',
                      }}
                    >
                      Progress. Connect. Succeed.
                    </div>
                    <img
                      src="/document/PNG/PCS-Ribbon-Banner.png"
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '38%',
                        left: '20%',
                        width: '50%',
                        height: '7.5%',
                        objectFit: 'contain',
                        pointerEvents: 'none',
                        zIndex: 2,
                      }}
                    />
                    <img
                      src="/document/PNG/PCS-R-Badge.png"
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '16.8%',
                        left: '78%',
                        width: '17%',
                        height: '50%',
                        objectFit: 'contain',
                        pointerEvents: 'none',
                        zIndex: 2,
                      }}
                    />
                    {/* Badge ring text + stars. Units: 1 = 1px of the 460px reference badge. */}
                    <svg
                      aria-hidden="true"
                      viewBox="-230 -230 460 460"
                      style={{
                        position: 'absolute',
                        top: BADGE_CENTER_Y,
                        left: BADGE_CENTER_X,
                        width: BADGE_SVG_WIDTH,
                        height: 'auto',
                        aspectRatio: '1 / 1',
                        transform: 'translate(-50%, -50%)',
                        overflow: 'visible',
                        pointerEvents: 'none',
                        zIndex: 3,
                      }}
                    >
                      <defs>
                        {/* top arc: left -> right over the top (clockwise) */}
                        <path id="completion-badge-arc-top" d="M -119.5,0 A 119.5,119.5 0 0 1 119.5,0" />
                        {/* bottom arc: left -> right under the bottom (counter-clockwise) */}
                        <path id="completion-badge-arc-bottom" d="M -146.5,0 A 146.5,146.5 0 0 0 146.5,0" />
                      </defs>
                      <text
                        fill="#ffffff"
                        fontFamily="'WF Visual Sans', Arial, sans-serif"
                        fontSize="33"
                        fontWeight="700"
                        textAnchor="middle"
                      >
                        <textPath
                          href="#completion-badge-arc-top"
                          startOffset="50%"
                          textLength="267"
                          lengthAdjust="spacing"
                        >
                          EXCELLENCE IN
                        </textPath>
                      </text>
                      <text
                        fill="#ffffff"
                        fontFamily="'WF Visual Sans', Arial, sans-serif"
                        fontSize="33"
                        fontWeight="700"
                        textAnchor="middle"
                      >
                        <textPath
                          href="#completion-badge-arc-bottom"
                          startOffset="50%"
                          textLength="310"
                          lengthAdjust="spacing"
                        >
                          PROGRAMMING
                        </textPath>
                      </text>
                      <polygon points="-128.0,-12.0 -124.6,-2.6 -114.7,-2.3 -122.6,3.8 -119.8,13.3 -128.0,7.7 -136.2,13.3 -133.4,3.8 -141.3,-2.3 -131.4,-2.6" fill="#ffb81c" />
                      <polygon points="128.0,-12.0 131.4,-2.6 141.3,-2.3 133.4,3.8 136.2,13.3 128.0,7.7 119.8,13.3 122.6,3.8 114.7,-2.3 124.6,-2.6" fill="#ffb81c" />
                    </svg>
                    <img
                      src="/document/PNG/PCS-Icon.png"
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '48.5%',
                        left: '86.5%',
                        width: '5.2%',
                        height: '7.8%',
                        objectFit: 'contain',
                        transform: 'translate(-50%, -50%)',
                        pointerEvents: 'none',
                        zIndex: 4,
                      }}
                    />
                    <img
                      src="/document/PNG/PCS-Location-Icon.png"
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '71.8%',
                        left: '80%',
                        width: '0.8%',
                        height: '2%',
                        objectFit: 'contain',
                        pointerEvents: 'none',
                        zIndex: 2,
                      }}
                    />
                    <img
                      src="/document/PNG/PCS-Mail-Icon.png"
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '77.9%',
                        left: '80%',
                        width: '0.8%',
                        height: '2%',
                        objectFit: 'contain',
                        pointerEvents: 'none',
                        zIndex: 2,
                      }}
                    />
                    <img
                      src="/document/PNG/PCS-Website-Icon.png"
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '84.2%',
                        left: '80%',
                        width: '0.8%',
                        height: '2%',
                        objectFit: 'contain',
                        pointerEvents: 'none',
                        zIndex: 2,
                      }}
                    />

                    <div
                      className="absolute z-10 text-center font-extrabold leading-none text-[#211d5b]"
                      style={{
                        top: '18%',
                        left: '14%',
                        width: '62%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      <div style={{ fontSize: '60px' }}>CERTIFICATE</div>
                      <div style={{ marginTop: '3px', fontSize: '33px' }}>
                        <span
                          data-gradient-text="true"
                          style={{
                            display: 'inline-block',
                            backgroundImage:
                              'linear-gradient(90deg, #2b1f62 0%, #4a2067 30%, #6f206b 55%, #8f206d 78%, #ab2070 100%)',
                            WebkitBackgroundClip: 'text',
                            backgroundClip: 'text',
                            WebkitTextFillColor: 'transparent',
                            color: 'transparent',
                          }}
                        >
                          OF COMPLETION
                        </span>
                      </div>
                    </div>
                    <div
                      className="absolute left-[45%] top-[34%] z-10 -translate-x-1/2 whitespace-nowrap text-center text-[17px] font-bold text-[#211d5b]"
                      style={{ fontFamily: "'WF Visual Sans', sans-serif" }}
                    >
                      Certificate No: {previewCertificateNumber}
                    </div>

                    <div
                      className="absolute z-10 text-center text-[22px] font-bold text-[#211d5b]"
                      style={{
                        top: '39%',
                        left: '20%',
                        width: '50%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      This Certificate is Proudly Presented to
                    </div>
                    <div
                      className="absolute z-10 border-b-2 border-[#211d5b]"
                      style={{ top: '53%', left: '15%', width: '57%' }}
                    />
                    <div
                      className="absolute z-10 text-center text-[24px] font-bold text-[#211d5b]"
                      style={{
                        top: '48.5%',
                        left: '15%',
                        width: '57%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      {previewDetails.studentName}
                    </div>
                    <div
                      className="absolute z-10 text-center text-[16px] font-bold text-[#211d5b]"
                      style={{
                        top: '54.3%',
                        left: '15%',
                        width: '57%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      for successfully completing the
                    </div>
                    <div
                      className="absolute left-[45%] top-[59%] z-10 flex -translate-x-1/2 justify-center gap-5 whitespace-nowrap text-[22px] font-bold uppercase text-[#211d5b]"
                      style={{ fontFamily: "'WF Visual Sans', sans-serif" }}
                    >
                      {COMPLETION_TYPES.map((type) => {
                        const checked = previewCompletionTypes.includes(type);
                        return (
                          <span key={type} className="inline-flex items-center gap-3">
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border-2 border-[#211d5b] text-[16px] leading-none">
                              {checked ? (
                                <svg
                                  viewBox="0 0 24 24"
                                  width="16"
                                  height="16"
                                  aria-hidden="true"
                                  style={{ display: 'block' }}
                                >
                                  <path
                                    d="M4.5 12.5 L9.5 17.5 L19.5 6.5"
                                    fill="none"
                                    stroke="#211d5b"
                                    strokeWidth="3.2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              ) : null}
                            </span>
                            {type}
                          </span>
                        );
                      })}
                    </div>
                    <div
                      className="absolute z-10 text-[16px] font-bold text-[#211d5b]"
                      style={{
                        top: '66%',
                        left: '15%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      on
                    </div>
                    <div
                      className="absolute z-10 border-b-2 border-[#211d5b] text-center text-[22px] font-bold text-[#211d5b]"
                      style={{
                        top: '64.4%',
                        left: '19%',
                        width: '53%',
                        minHeight: '22px',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      {previewDetails.courseTitle}
                    </div>
                    <div
                      className="absolute z-10 flex text-[16px] font-bold text-[#211d5b]"
                      style={{
                        top: '70.2%',
                        left: '20%',
                        width: '50%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      <div className="flex w-1/2 items-end gap-2">
                        <span>from</span>
                        <span className="flex-1 border-b-2 border-[#211d5b] text-center">
                          {formatCompletionDate(previewDetails.fromDate)}
                        </span>
                      </div>
                      <div className="ml-6 flex w-1/2 items-end gap-2">
                        <span>to</span>
                        <span className="flex-1 border-b-2 border-[#211d5b] text-center">
                          {formatCompletionDate(previewDetails.toDate)}
                        </span>
                      </div>
                    </div>
                    <div
                      className="absolute z-10 text-center text-[16px] font-semibold leading-[1.45] text-[#211d5b]"
                      style={{
                        top: '75.5%',
                        left: '14%',
                        width: '60%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      <div>
                        During the session the performance of the candidate was found to be good.
                      </div>
                      <div>
                        We congratulate them on this accomplishment and wish them continued
                      </div>
                      <div>success in their future endeavors.</div>
                    </div>
                    <div
                      className="absolute z-10 text-center text-[12px] font-bold uppercase tracking-[0.12em] text-[#ed0b72]"
                      style={{
                        top: '70%',
                        left: '77%',
                        width: '14%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      PLACE..
                    </div>
                    <div
                      className="absolute z-10 text-center text-[15px] font-semibold text-black"
                      style={{
                        top: '71.5%',
                        left: '77.2%',
                        width: '14%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      Surandai
                    </div>
                    <div
                      className="absolute z-10 text-center text-[12px] font-bold uppercase tracking-[0.12em] text-[#ed0b72]"
                      style={{
                        top: '76%',
                        left: '77.7%',
                        width: '14%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      CONNECT..
                    </div>
                    <div
                      className="absolute z-10 whitespace-nowrap text-center text-[14px] font-semibold text-black"
                      style={{
                        top: '77.7%',
                        left: '79.3%',
                        width: '16%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      Contact@pcstech.in
                    </div>
                    <div
                      className="absolute z-10 text-center text-[12px] font-bold uppercase tracking-[0.12em] text-[#ed0b72]"
                      style={{
                        top: '82%',
                        left: '77.5%',
                        width: '14%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      SEARCH..
                    </div>
                    <div
                      className="absolute z-10 text-center text-[14px] font-semibold text-black"
                      style={{
                        top: '83.7%',
                        left: '79.2%',
                        width: '14%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      www.pcstech.in
                    </div>
                    <div
                      className="absolute z-10 flex items-center gap-[3px] whitespace-nowrap text-[10px] font-semibold text-black"
                      style={{
                        top: '86.8%',
                        left: '81.5%',
                        width: '15%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      <img
                        src="/document/PNG/Facebook, LinkedIn, and Instagram Icons.png"
                        alt="Facebook, LinkedIn, and Instagram"
                        className="h-auto w-12 shrink-0"
                      />
                      <span>/ pcstechsurandai</span>
                    </div>
                    <div
                      className="absolute z-10 text-center font-bold text-[#211d5b]"
                      style={{
                        top: '89%',
                        left: '15%',
                        
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      <div className="text-[17px]">
                        {formatCompletionDate(previewDetails.dateOfIssue)}
                      </div>
                      <div className="text-[16px]" style={{ marginTop: '2px' }}>
                        Date Of Issue
                      </div>
                    </div>
                    {previewDetails.signatureImage && (
                      <img
                        src={previewDetails.signatureImage}
                        alt="Authorized signature"
                        style={{
                          position: 'absolute',
                          top: '85.5%',
                          left: '58%',
                          width: '18%',
                          height: '8%',
                          objectFit: 'contain',
                          zIndex: 2,
                        }}
                      />
                    )}
                    <div
                      className="absolute z-10 text-center text-[16px] font-bold text-[#211d5b]"
                      style={{
                        top: '93%',
                        left: '57%',
                        width: '20%',
                        fontFamily: "'WF Visual Sans', Arial, sans-serif",
                      }}
                    >
                      Authorized Signatory
                    </div>

                  </section>
                </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CompletionCertificate;