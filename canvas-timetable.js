/**
 * 한움에스테틱 CRM/ERP - HTML5 Canvas API 기반 일간 예약 타임테이블 모듈
 *
 * [주요 기능]
 * 1. 09:00 ~ 21:00 시간 그리드 및 30분 단위 보조선 렌더링
 * 2. HiDPI(Retina) 디스플레이 선명도 보정 (devicePixelRatio)
 * 3. 같은 시간대 겹치는 예약 자동 열(Column) 분할 배치
 * 4. 예약 블록 클릭 -> 상세/관리완료 모달 호출
 * 5. 빈 시간 영역 클릭 -> 30분 단위 스냅 후 새 예약 모달 호출
 * 6. 오늘 날짜인 경우 현재 시각 표시선 렌더링
 */
(function (global) {
  'use strict';

  const CanvasTimetable = {
    canvas: null,
    ctx: null,
    dateStr: '',
    startHour: 9,
    endHour: 21,
    hourHeight: 68,   // 1시간당 세로 높이(px)
    leftGutter: 72,   // 좌측 시간 라벨 영역 너비(px)
    topPadding: 20,   // 상하 여백(px)
    hitBoxes: [],     // 마우스 클릭/호버 판정용 예약 블록 좌표 목록
    hoveredId: null,
    resizeTimer: null,

    // 예약 상태별 색상 팔레트 (Tailwind 배지 색상과 통일)
    STATUS_COLORS: {
      '예약대기': { bg: '#FEF3C7', border: '#F59E0B', text: '#92400E' },
      '예약확정': { bg: '#E0F2FE', border: '#0EA5E9', text: '#075985' },
      '관리완료': { bg: '#D1FAE5', border: '#10B981', text: '#065F46' },
      '취소':     { bg: '#E7E5E4', border: '#A8A29E', text: '#57534E' },
      '노쇼':     { bg: '#FFE4E6', border: '#F43F5E', text: '#9F1239' }
    },

    /**
     * 캔버스 크기 계산(HiDPI 보정) 및 렌더링 진입점
     * @param {string} dateStr - 'YYYY-MM-DD' 형식의 날짜 문자열
     */
    render(dateStr) {
      try {
        this.dateStr = dateStr;
        this.canvas = document.getElementById('dailyTimetableCanvas');
        if (!this.canvas) return;

        this.ctx = this.canvas.getContext('2d');
        if (!this.ctx) return;

        // 부모 컨테이너 너비 기준으로 반응형 폭 설정 (최소 520px 보장)
        const parentWidth = this.canvas.parentElement ? this.canvas.parentElement.clientWidth : 640;
        const cssWidth = Math.max(parentWidth || 640, 520);
        const totalHours = this.endHour - this.startHour + 1;
        const cssHeight = this.topPadding * 2 + totalHours * this.hourHeight;

        // Retina/고해상도 화면에서 흐림 방지
        const dpr = global.devicePixelRatio || 1;
        this.canvas.style.width = `${cssWidth}px`;
        this.canvas.style.height = `${cssHeight}px`;
        this.canvas.width = Math.floor(cssWidth * dpr);
        this.canvas.height = Math.floor(cssHeight * dpr);

        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.draw(cssWidth, cssHeight);
        this.attachEvents();
      } catch (err) {
        console.error('[CanvasTimetable] 렌더링 오류:', err);
      }
    },

    /**
     * 시간 문자열('HH:mm')을 startHour 기준 분(minute) 오프셋으로 변환
     */
    toMinuteOffset(timeStr) {
      const normalized = typeof global.normalizeTimeStr === 'function'
        ? global.normalizeTimeStr(timeStr, '11:00')
        : String(timeStr || '11:00');
      const parts = normalized.split(':').map(Number);
      const hh = isNaN(parts[0]) ? 11 : parts[0];
      const mm = isNaN(parts[1]) ? 0 : parts[1];
      return (hh - this.startHour) * 60 + mm;
    },

    /**
     * 겹치는 예약이 서로 가리지 않도록 열(col, totalCols) 인덱스 계산
     */
    computeLayout(appts) {
      const items = appts.map(apt => {
        const startMin = this.toMinuteOffset(apt.startTime);
        const duration = Math.max(30, Number(apt.duration) || 60);
        return { apt, startMin, endMin: startMin + duration, duration, col: 0, totalCols: 1 };
      }).sort((a, b) => a.startMin - b.startMin || b.duration - a.duration);

      // 겹치는 그룹별로 열 배치
      const active = [];
      items.forEach(item => {
        // 현재 시작 시간 이전에 끝난 항목 제거
        for (let i = active.length - 1; i >= 0; i--) {
          if (active[i].endMin <= item.startMin) active.splice(i, 1);
        }
        const usedCols = new Set(active.map(x => x.col));
        let col = 0;
        while (usedCols.has(col)) col++;
        item.col = col;
        active.push(item);

        const maxCols = Math.max(...active.map(x => x.col)) + 1;
        active.forEach(x => {
          x.totalCols = Math.max(x.totalCols, maxCols);
        });
      });

      return items;
    },

    /**
     * 실제 캔버스 드로잉 로직
     */
    draw(width, height) {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, width, height);

      // 1. 전체 배경 및 좌측 시간대 영역 배경
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = '#FAF7F2';
      ctx.fillRect(0, 0, this.leftGutter, height);

      // 2. 시간별 가로선 및 라벨 그리기
      ctx.font = '600 12px "Noto Sans KR", Inter, sans-serif';
      ctx.textBaseline = 'middle';

      for (let h = this.startHour; h <= this.endHour; h++) {
        const y = this.topPadding + (h - this.startHour) * this.hourHeight;

        // 정시 실선
        ctx.strokeStyle = '#E8DDD0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(this.leftGutter, y);
        ctx.lineTo(width, y);
        ctx.stroke();

        // 30분 점선 보조선
        if (h < this.endHour) {
          ctx.save();
          ctx.strokeStyle = '#F3ECE1';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(this.leftGutter, y + this.hourHeight / 2);
          ctx.lineTo(width, y + this.hourHeight / 2);
          ctx.stroke();
          ctx.restore();
        }

        // 좌측 시간 라벨
        ctx.fillStyle = '#735A44';
        ctx.textAlign = 'right';
        ctx.fillText(`${String(h).padStart(2, '0')}:00`, this.leftGutter - 12, y);
      }

      // 좌측 시간대 세로 구분선
      ctx.strokeStyle = '#E8DDD0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.leftGutter, 0);
      ctx.lineTo(this.leftGutter, height);
      ctx.stroke();

      // 3. 예약 블록 렌더링 및 HitBox 등록
      this.hitBoxes = [];
      const appointments = (global.state && Array.isArray(global.state.appointments))
        ? global.state.appointments
        : [];
      const dayAppts = appointments.filter(a => a.date === this.dateStr);
      const laidOut = this.computeLayout(dayAppts);

      const contentLeft = this.leftGutter + 12;
      const contentWidth = width - this.leftGutter - 24;
      const colGap = 6;

      laidOut.forEach(item => {
        const { apt, startMin, duration, col, totalCols } = item;
        const colWidth = (contentWidth - colGap * (totalCols - 1)) / totalCols;
        const x = contentLeft + col * (colWidth + colGap);
        const y = this.topPadding + (startMin / 60) * this.hourHeight;
        const w = Math.max(80, colWidth);
        const h = Math.max(36, (duration / 60) * this.hourHeight - 4);

        this.hitBoxes.push({ id: apt.id, x, y, w, h, apt });

        const palette = this.STATUS_COLORS[apt.status] || {
          bg: '#F3ECE1', border: '#8B6F56', text: '#3D2F24'
        };
        const isHovered = this.hoveredId === apt.id;

        // 둥근 사각형 배경 및 테두리
        this.roundRect(ctx, x, y + 2, w, h, 10);
        ctx.fillStyle = palette.bg;
        ctx.fill();
        ctx.lineWidth = isHovered ? 2.5 : 1.5;
        ctx.strokeStyle = palette.border;
        ctx.stroke();

        // 좌측 상태 강조 바
        ctx.fillStyle = palette.border;
        ctx.fillRect(x, y + 8, 4, Math.max(12, h - 12));

        // 텍스트 영역 클리핑 (카드 밖으로 글자 넘침 방지)
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 10, y + 4, Math.max(10, w - 16), Math.max(10, h - 6));
        ctx.clip();

        ctx.textAlign = 'left';
        ctx.fillStyle = palette.text;
        ctx.font = '700 13px "Noto Sans KR", sans-serif';
        ctx.fillText(
          `${apt.startTime} (${duration}분) · ${apt.customerName} [${apt.status}]`,
          x + 12,
          y + 18
        );

        if (h >= 48) {
          ctx.font = '400 12px "Noto Sans KR", sans-serif';
          const noteSuffix = apt.requestNote ? ` — ${apt.requestNote}` : '';
          ctx.fillText(`${apt.programName}${noteSuffix}`, x + 12, y + 36);
        }
        ctx.restore();
      });

      // 4. 오늘 날짜인 경우 현재 시각 빨간선 표시
      if (typeof global.TODAY === 'string' && this.dateStr === global.TODAY) {
        const now = new Date();
        const nowMins = (now.getHours() - this.startHour) * 60 + now.getMinutes();
        const maxMins = (this.endHour - this.startHour + 1) * 60;
        if (nowMins >= 0 && nowMins <= maxMins) {
          const nowY = this.topPadding + (nowMins / 60) * this.hourHeight;
          ctx.strokeStyle = '#E11D48';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(this.leftGutter, nowY);
          ctx.lineTo(width, nowY);
          ctx.stroke();

          ctx.fillStyle = '#E11D48';
          ctx.beginPath();
          ctx.arc(this.leftGutter, nowY, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },

    /**
     * 둥근 사각형 패스 헬퍼
     */
    roundRect(ctx, x, y, w, h, r) {
      const radius = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + radius, y);
      ctx.lineTo(x + w - radius, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
      ctx.lineTo(x + w, y + h - radius);
      ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
      ctx.lineTo(x + radius, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
      ctx.lineTo(x, y + radius);
      ctx.quadraticCurveTo(x, y, x + radius, y);
      ctx.closePath();
    },

    /**
     * 마우스 호버 및 클릭 이벤트 바인딩
     */
    attachEvents() {
      if (!this.canvas) return;

      this.canvas.onmousemove = (e) => {
        const { x, y } = this.getPointerPos(e);
        const hit = this.hitBoxes.find(
          b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h
        );
        const nextId = hit ? hit.id : null;
        const hoverLabel = document.getElementById('canvasHoverInfo');

        if (hoverLabel) {
          hoverLabel.textContent = hit
            ? `${hit.apt.startTime} ${hit.apt.customerName} (${hit.apt.programName})`
            : '';
        }

        if (nextId !== this.hoveredId) {
          this.hoveredId = nextId;
          const w = parseFloat(this.canvas.style.width) || 640;
          const h = parseFloat(this.canvas.style.height) || 800;
          this.draw(w, h);
        }
      };

      this.canvas.onmouseleave = () => {
        if (this.hoveredId !== null) {
          this.hoveredId = null;
          const w = parseFloat(this.canvas.style.width) || 640;
          const h = parseFloat(this.canvas.style.height) || 800;
          this.draw(w, h);
        }
        const hoverLabel = document.getElementById('canvasHoverInfo');
        if (hoverLabel) hoverLabel.textContent = '';
      };

      this.canvas.onclick = (e) => {
        const { x, y } = this.getPointerPos(e);

        // 1) 예약 블록 클릭 -> 상세/관리완료 모달 열기
        const hit = this.hitBoxes.find(
          b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h
        );
        if (hit && typeof global.openAppointmentDetailOrEdit === 'function') {
          global.openAppointmentDetailOrEdit(hit.id);
          return;
        }

        // 2) 빈 시간대 클릭 -> 30분 단위로 스냅하여 새 예약 모달 열기
        if (x > this.leftGutter && typeof global.openAppointmentModal === 'function') {
          const clickedMins = ((y - this.topPadding) / this.hourHeight) * 60;
          const snapped = Math.max(0, Math.round(clickedMins / 30) * 30);
          const hh = Math.min(this.endHour, this.startHour + Math.floor(snapped / 60));
          const mm = snapped % 60;
          const timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
          global.openAppointmentModal(this.dateStr, null, timeStr);
        }
      };
    },

    /**
     * CSS 픽셀 기준 마우스 좌표 계산
     */
    getPointerPos(e) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
    }
  };

  // 브라우저 창 크기 변경 시 디바운스 후 Canvas 자동 리사이즈
  global.addEventListener('resize', () => {
    clearTimeout(CanvasTimetable.resizeTimer);
    CanvasTimetable.resizeTimer = setTimeout(() => {
      if (
        global.currentView === 'calendar' &&
        global.calendarMode === 'day' &&
        typeof global.formatDateISO === 'function' &&
        global.calendarCursor
      ) {
        CanvasTimetable.render(global.formatDateISO(global.calendarCursor));
      }
    }, 120);
  });

  // 전역 객체로 노출
  global.CanvasTimetable = CanvasTimetable;
})(window);