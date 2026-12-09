import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { db } from '../../db/database';
import { calculateLubricantRowTotal } from '../../db/storageService';
import { upsertUserStationData } from '../../services/dbStorageService';
import { useExcelNavigation } from '../../hooks/useExcelNavigation';
import {
  Droplet,
  Package,
  IndianRupee,
  Plus,
  Download,
  Search,
  Calendar,
  FileSpreadsheet,
  Trash2,
  X,
  Layers,
  Pencil,
  Save
} from 'lucide-react';
import NumericInput from '../common/NumericInput';

export default function LubricantsStock() {
  useExcelNavigation();
  const { currentUser } = useAuth();
  const {
    selectedDate,
    showToast,
    productCatalog,
    updateProductCatalog,
    lubricants = [],
    lubricantProducts = [],
    addLubricantProduct = () => {},
    updateLubricantProducts = () => {},
    deleteLubricantProduct = () => {},
    markDirty,
    registerModuleHandlers,
    commitAllChanges
  } = useApp();

  const [loading, setLoading] = useState(true);
  const [lubeSalesRecords, setLubeSalesRecords] = useState([]);

  // Month & Filter State
  const [selectedMonth, setSelectedMonth] = useState(() => {
    return selectedDate ? selectedDate.slice(0, 7) : new Date().toISOString().slice(0, 7);
  });
  const [searchTerm, setSearchTerm] = useState('');

  // Removed Products State (Persisted per-user in localStorage)
  const readRemovedProducts = (uid) => {
    try {
      const key = uid ? `mypump_${uid}_lube_removed_products` : 'lube_removed_products';
      const saved = localStorage.getItem(key);
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  };
  const [removedProducts, setRemovedProducts] = useState(() => readRemovedProducts(currentUser?.id));

  useEffect(() => {
    setRemovedProducts(readRemovedProducts(currentUser?.id));
  }, [currentUser?.id]);

  const readSavedMatrixForMonth = (month, userId) => {
    try {
      if (userId) {
        const userMonthSaved = localStorage.getItem(`mypump_${userId}_lube_stock_matrix_${month}`);
        if (userMonthSaved) {
          const parsed = JSON.parse(userMonthSaved);
          if (parsed && typeof parsed === 'object') return parsed;
        }
        const userLubesSaved = localStorage.getItem(`mypump_${userId}_lubricants`);
        if (userLubesSaved) {
          const parsedLubes = JSON.parse(userLubesSaved);
          if (parsedLubes?.stockMatrixByMonth?.[month]) {
            return parsedLubes.stockMatrixByMonth[month];
          }
        }
        return {};
      }
      const saved = localStorage.getItem(`lube_stock_matrix_${month}`);
      return saved ? JSON.parse(saved) : {};
    } catch (err) {
      return {};
    }
  };

  // Stock Matrix Opening & Receipts state (persisted to user-scoped localStorage & Supabase)
  const [stockMatrix, setStockMatrix] = useState(() => readSavedMatrixForMonth(selectedMonth, currentUser?.id));
  const stockMatrixRef = useRef(stockMatrix);
  stockMatrixRef.current = stockMatrix;
  const cloudSyncTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (cloudSyncTimerRef.current) clearTimeout(cloudSyncTimerRef.current);
    };
  }, []);

  const lubricantProductsRef = useRef(lubricantProducts);
  lubricantProductsRef.current = lubricantProducts;

  const persistStockMatrix = async (updatedMatrix, monthToSave = selectedMonth, productsOverride = null) => {
    try {
      const uid = userIdRef.current || currentUser?.id;
      if (uid) {
        localStorage.setItem(`mypump_${uid}_lube_stock_matrix_${monthToSave}`, JSON.stringify(updatedMatrix));
        let prevStore = {};
        try {
          const raw = localStorage.getItem(`mypump_${uid}_lubricants`);
          if (raw) prevStore = JSON.parse(raw) || {};
        } catch (e) {}

        const resolvedProducts = Array.isArray(productsOverride)
          ? productsOverride
          : (Array.isArray(lubricantProductsRef.current) ? lubricantProductsRef.current : (prevStore.products || []));

        const lubricantsStore = {
          ...prevStore,
          products: resolvedProducts,
          stockMatrixByMonth: {
            ...(prevStore.stockMatrixByMonth || {}),
            [monthToSave]: updatedMatrix
          },
          updatedAt: new Date().toISOString()
        };
        localStorage.setItem(`mypump_${uid}_lubricants`, JSON.stringify(lubricantsStore));
        localStorage.setItem(`mypump_${uid}_lubricants_products`, JSON.stringify(resolvedProducts));
        localStorage.setItem(`mypump_${uid}_lubricant_products`, JSON.stringify(resolvedProducts));

        if (cloudSyncTimerRef.current) clearTimeout(cloudSyncTimerRef.current);
        await upsertUserStationData(uid, {
          lubricantProducts: resolvedProducts,
          otherAccounts: { lubricantsStock: lubricantsStore }
        }).catch(err => console.warn('[LubricantsStock] Cloud sync warning:', err));
      } else {
        localStorage.setItem(`lube_stock_matrix_${monthToSave}`, JSON.stringify(updatedMatrix));
      }
    } catch (err) {
      console.error('Error saving stock matrix to local storage:', err);
    }
  };

  // Register explicit Save & Discard handlers with Excel Unsaved Changes Guard
  const selectedMonthRef = useRef(selectedMonth);
  selectedMonthRef.current = selectedMonth;
  const userIdRef = useRef(currentUser?.id);
  userIdRef.current = currentUser?.id;

  useEffect(() => {
    if (!registerModuleHandlers) return;
    return registerModuleHandlers({
      onSave: async () => {
        await persistStockMatrix(stockMatrixRef.current, selectedMonthRef.current);
        showToast('Saved Lubricants Stock Matrix to your account!', 'success');
      },
      onDiscard: () => {
        const saved = readSavedMatrixForMonth(selectedMonthRef.current, userIdRef.current);
        stockMatrixRef.current = saved;
        setStockMatrix(saved);
      }
    });
  }, [registerModuleHandlers]);

  // Re-load stockMatrix & sales records on month/user change or event trigger
  useEffect(() => {
    let isMounted = true;
    const handleRefresh = () => {
      if (!isMounted) return;
      loadLubeSalesRecords(false);
      const parsed = readSavedMatrixForMonth(selectedMonth, currentUser?.id);
      setStockMatrix(prev => {
        if (JSON.stringify(prev) === JSON.stringify(parsed)) return prev;
        stockMatrixRef.current = parsed;
        return parsed;
      });
    };

    handleRefresh();

    window.addEventListener('lubricant_matrix_updated', handleRefresh);
    window.addEventListener('pump_product_catalog_updated', handleRefresh);
    window.addEventListener('storage', handleRefresh);

    return () => {
      isMounted = false;
      window.removeEventListener('lubricant_matrix_updated', handleRefresh);
      window.removeEventListener('pump_product_catalog_updated', handleRefresh);
      window.removeEventListener('storage', handleRefresh);
    };
  }, [selectedMonth, currentUser?.id]);

  // Helper to update working draft stock matrix atomically (persisted on explicit Save / Yes prompt)
  const updateStockMatrix = (productName, fieldOrPatch, value) => {
    const patch = typeof fieldOrPatch === 'string'
      ? { [fieldOrPatch]: value }
      : (fieldOrPatch || {});

    const currentMatrix = stockMatrixRef.current || {};
    const currentRow = currentMatrix[productName] || {
      openingTins: 0,
      openingLiters: 0,
      receiptDate: '',
      receiptTins: 0,
      receiptLiters: 0
    };

    const updated = {
      ...currentMatrix,
      [productName]: {
        ...currentRow,
        ...patch
      }
    };

    stockMatrixRef.current = updated;
    setStockMatrix(updated);
    if (markDirty) markDirty();

    const uid = userIdRef.current || currentUser?.id;
    const activeMonth = selectedMonthRef.current || selectedMonth;
    try {
      if (uid) {
        localStorage.setItem(`mypump_${uid}_lube_stock_matrix_${activeMonth}`, JSON.stringify(updated));
      } else {
        localStorage.setItem(`lube_stock_matrix_${activeMonth}`, JSON.stringify(updated));
      }
    } catch (e) {}

    if (cloudSyncTimerRef.current) clearTimeout(cloudSyncTimerRef.current);
    cloudSyncTimerRef.current = setTimeout(() => {
      persistStockMatrix(stockMatrixRef.current, selectedMonthRef.current || activeMonth);
    }, 450);
  };

  // Modal State for Add Product Row vs Sales Entry & Edit Product Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [modalTab, setModalTab] = useState('product'); // 'product' | 'entry'
  const [editingProduct, setEditingProduct] = useState(null);

  // New Product Row Form State
  const [newProduct, setNewProduct] = useState({
    name: '',
    volume: '1',
    unit: 'Liter',
    price: '380',
    openingTins: '0',
    openingLiters: '0'
  });

  // Manual Shift Sales Entry Form State
  const [newEntry, setNewEntry] = useState({
    date: selectedDate || new Date().toISOString().split('T')[0],
    productName: '',
    litreVolume: 0,
    soldQty: 0,
    unitPrice: 0,
    totalSaleAmount: 0
  });

  // Sync month & newEntry date whenever Master Working Date (selectedDate) updates
  useEffect(() => {
    if (selectedDate) {
      const ym = selectedDate.slice(0, 7);
      setSelectedMonth(prev => (prev === ym ? prev : ym));
      setNewEntry(prev => ({ ...prev, date: selectedDate }));
    }
  }, [selectedDate]);

  // Load Lubricants Sales Records from IndexedDB
  useEffect(() => {
    loadLubeSalesRecords(true);
  }, [selectedDate, selectedMonth]);

  const loadLubeSalesRecords = async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const records = await db.lubricants.toArray();
      setLubeSalesRecords(prev => (JSON.stringify(prev) === JSON.stringify(records) ? prev : records));
    } catch (err) {
      console.error('Error loading lubricant sales records:', err);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  // Derive dynamic days in month (e.g. Sept 2026 = 30 days)
  const { daysArray, daysInMonth } = useMemo(() => {
    const [yearStr, monthStr] = selectedMonth.split('-');
    const year = parseInt(yearStr, 10) || new Date().getFullYear();
    const monthIndex = (parseInt(monthStr, 10) || (new Date().getMonth() + 1)) - 1;
    const count = new Date(year, monthIndex + 1, 0).getDate();
    return {
      daysInMonth: count,
      daysArray: Array.from({ length: count }, (_, i) => i + 1)
    };
  }, [selectedMonth]);

  // Extract catalog products strictly from active user's station-level lubricantProducts master
  const catalogProducts = useMemo(() => {
    const list = [];

    if (Array.isArray(lubricantProducts) && lubricantProducts.length > 0) {
      lubricantProducts.forEach(item => {
        if (item && item.name) {
          const vol = parseFloat(item.volume || item.packVolume || item.defaultVolume) || 1.0;
          list.push({
            id: item.id || item.name,
            name: item.name,
            unit: item.unit || item.defaultUnit || 'Liter',
            volume: vol,
            packVolume: vol,
            price: parseFloat(item.price || item.defaultPrice) || 0
          });
        }
      });
    }

    return list;
  }, [lubricantProducts]);

  // Filter products by search term
  const filteredProducts = useMemo(() => {
    if (!searchTerm.trim()) return catalogProducts;
    const q = searchTerm.toLowerCase().trim();
    return catalogProducts.filter(p => p.name.toLowerCase().includes(q));
  }, [catalogProducts, searchTerm]);

  // Index daily sales from IndexedDB & LIVE sync from Rojmel Section B:
  // TINS = Total number of tins/packs sold (Sold Qty)
  // LITER = Total litres sold (Sold Qty * Volume per Tin)
  const dailySalesMap = useMemo(() => {
    const map = {};

    // 1. Seed historical records from IndexedDB
    lubeSalesRecords.forEach(rec => {
      if (!rec.date || !rec.date.startsWith(selectedMonth)) return;
      const parts = rec.date.split('-');
      const day = parseInt(parts[2], 10);
      if (isNaN(day)) return;

      const pName = rec.productName;
      if (!pName) return;
      if (!map[pName]) map[pName] = {};
      if (!map[pName][day]) {
        map[pName][day] = { tins: 0, liters: 0, soldQty: 0, totalVolume: 0, totalAmount: 0 };
      }

      const matchedProd = catalogProducts.find(p => p.name.toLowerCase() === pName.toLowerCase());
      const rawQty = rec.soldQty !== undefined && rec.soldQty !== null && rec.soldQty !== '' ? rec.soldQty : rec.soldCount;
      const rawVol = rec.litreVolume !== undefined && rec.litreVolume !== null && rec.litreVolume !== '' ? rec.litreVolume : rec.volume;
      const qty = parseFloat(rawQty) || 0;
      const packVol = parseFloat(rawVol) || matchedProd?.packVolume || matchedProd?.volume || 1;
      const totalLitres = Number((qty * packVol).toFixed(2));
      const amt = calculateLubricantRowTotal(rec);

      map[pName][day].tins += qty;
      map[pName][day].liters += totalLitres;
      map[pName][day].soldQty += qty;
      map[pName][day].totalVolume += totalLitres;
      map[pName][day].totalAmount += amt;
    });

    // 2. LIVE OVERLAY from Rojmel Section B (lubricants state in AppContext)
    const safeLiveLubricants = Array.isArray(lubricants) ? lubricants : [];
    if (selectedDate && selectedDate.startsWith(selectedMonth) && safeLiveLubricants.length > 0) {
      const parts = selectedDate.split('-');
      const activeDay = parseInt(parts[2], 10);
      if (!isNaN(activeDay)) {
        const liveClearedProducts = new Set();
        safeLiveLubricants.forEach(item => {
          if (!item || !item.productName) return;
          const pName = item.productName;
          if (!map[pName]) map[pName] = {};

          if (!liveClearedProducts.has(pName)) {
            map[pName][activeDay] = {
              tins: 0,
              liters: 0,
              soldQty: 0,
              totalVolume: 0,
              totalAmount: 0,
              isLiveSynced: true
            };
            liveClearedProducts.add(pName);
          }

          const matchedProd = catalogProducts.find(p => p.name.toLowerCase() === pName.toLowerCase());
          const rawVol = item.litreVolume !== undefined && item.litreVolume !== null && item.litreVolume !== '' ? item.litreVolume : item.volume;
          const rawSold = item.soldQty !== undefined && item.soldQty !== null && item.soldQty !== '' ? item.soldQty : item.soldCount;
          const packVol = parseFloat(rawVol) || matchedProd?.packVolume || matchedProd?.volume || 0;
          const sold = parseFloat(rawSold) || 0;
          const totalLitres = Number((sold * packVol).toFixed(2));
          const amt = calculateLubricantRowTotal(item);

          map[pName][activeDay].tins += sold;
          map[pName][activeDay].liters = Number((map[pName][activeDay].liters + totalLitres).toFixed(2));
          map[pName][activeDay].soldQty += sold;
          map[pName][activeDay].totalVolume = Number((map[pName][activeDay].totalVolume + totalLitres).toFixed(2));
          map[pName][activeDay].totalAmount = Number((map[pName][activeDay].totalAmount + amt).toFixed(2));
        });
      }
    }

    return map;
  }, [lubeSalesRecords, selectedMonth, selectedDate, lubricants, catalogProducts]);

  // Compute Grand Metrics Across All Products for the Month
  const { totalMonthDispensedVolume, totalMonthSoldQty, totalMonthRevenue } = useMemo(() => {
    let volume = 0;
    let qty = 0;
    let revenue = 0;

    catalogProducts.forEach(prod => {
      daysArray.forEach(d => {
        const cell = dailySalesMap[prod.name]?.[d];
        if (cell) {
          const q = cell.tins !== undefined ? cell.tins : (cell.soldQty || 0);
          const v = cell.liters !== undefined ? cell.liters : (cell.totalVolume || (q * (prod.volume || 1)));
          const a = cell.totalAmount || 0;
          qty += q;
          volume += v;
          revenue += a;
        }
      });
    });

    return {
      totalMonthDispensedVolume: volume,
      totalMonthSoldQty: qty,
      totalMonthRevenue: revenue
    };
  }, [catalogProducts, daysArray, dailySalesMap]);

  // Compute Column Footer Totals across filtered products
  const columnTotals = useMemo(() => {
    let openingTinsTotal = 0;
    let openingLitersTotal = 0;
    let receiptTinsTotal = 0;
    let receiptLitersTotal = 0;
    const dayTotals = {};
    daysArray.forEach(d => { dayTotals[d] = { tins: 0, liters: 0 }; });
    let closingTinsTotal = 0;
    let closingLitersTotal = 0;
    let purchaseTinsTotal = 0;

    filteredProducts.forEach(prod => {
      const rowStock = stockMatrix[prod.name] || {};
      const packVol = parseFloat(prod.packVolume ?? prod.volume) || 1;

      const openTins = parseFloat(rowStock.openingTins) || 0;
      const openLiters = (rowStock.openingLiters !== undefined && rowStock.openingLiters !== null && rowStock.openingLiters !== '')
        ? (parseFloat(rowStock.openingLiters) || 0)
        : Number((openTins * packVol).toFixed(2));
      openingTinsTotal += openTins;
      openingLitersTotal += openLiters;

      const recTins = parseFloat(rowStock.receiptTins) || 0;
      const recLiters = (rowStock.receiptLiters !== undefined && rowStock.receiptLiters !== null && rowStock.receiptLiters !== '')
        ? (parseFloat(rowStock.receiptLiters) || 0)
        : Number((recTins * packVol).toFixed(2));
      receiptTinsTotal += recTins;
      receiptLitersTotal += recLiters;
      purchaseTinsTotal += recTins;

      let prodRowTins = 0;
      let prodRowLiters = 0;

      daysArray.forEach(d => {
        const daySales = dailySalesMap[prod.name]?.[d];
        const tins = daySales?.tins !== undefined ? daySales.tins : (daySales?.soldQty || 0);
        const liters = daySales?.liters !== undefined ? daySales.liters : (daySales?.totalVolume || (tins * packVol));
        prodRowTins += tins;
        prodRowLiters += liters;
        if (dayTotals[d]) {
          dayTotals[d].tins += tins;
          dayTotals[d].liters += liters;
        }
      });

      const closeTins = openTins + recTins - prodRowTins;
      const closeLiters = openLiters + recLiters - prodRowLiters;
      closingTinsTotal += closeTins;
      closingLitersTotal += closeLiters;
    });

    return {
      openingTinsTotal,
      openingLitersTotal,
      receiptTinsTotal,
      receiptLitersTotal,
      dayTotals,
      closingTinsTotal,
      closingLitersTotal,
      purchaseTinsTotal
    };
  }, [filteredProducts, stockMatrix, daysArray, dailySalesMap]);

  // Handle Save New Product Row
  const handleSaveNewProductRow = async (e) => {
    if (e) e.preventDefault();
    if (!newProduct.name || !newProduct.name.trim()) {
      showToast('Please enter a product name', 'error');
      return;
    }

    const prodName = newProduct.name.trim();
    const packVol = parseFloat(newProduct.volume) || 1.0;
    const unitType = newProduct.unit || 'Liter';
    const priceVal = parseFloat(newProduct.price) || 0;
    const openTins = parseFloat(newProduct.openingTins) || 0;
    const openLiters = parseFloat(newProduct.openingLiters) || Number((openTins * packVol).toFixed(2));

    // 1. Update master catalog if product not present
    let catalogCopy = JSON.parse(JSON.stringify(productCatalog || []));
    let lubeCategory = catalogCopy.find(g => {
      const c = (g.category || '').toLowerCase();
      return c.includes('lube') || c.includes('oil');
    });

    if (!lubeCategory) {
      lubeCategory = { category: 'Lubricants & Engine Oils', items: [] };
      catalogCopy.push(lubeCategory);
    }

    const existingItem = lubeCategory.items.find(i => i.name.toLowerCase() === prodName.toLowerCase());
    if (!existingItem) {
      const newItem = {
        id: `lub-${Date.now()}`,
        name: prodName,
        defaultUnit: unitType,
        defaultTax: 'GST',
        defaultGst: 18,
        defaultVat: 0,
        defaultVolume: packVol,
        defaultPrice: priceVal
      };
      lubeCategory.items.push(newItem);

      if (updateProductCatalog) {
        await updateProductCatalog(catalogCopy);
      }
    }

    // Add to shared station-level Lubricants master in AppContext & persist immediately
    const updatedProducts = addLubricantProduct({
      id: existingItem ? existingItem.id : `lub-${Date.now()}`,
      name: prodName,
      unit: unitType,
      volume: packVol,
      price: priceVal
    }) || [];

    // 2. Set & immediately persist opening stock in matrix for current month
    const nextMatrix = {
      ...(stockMatrixRef.current || {}),
      [prodName]: {
        ...(stockMatrixRef.current?.[prodName] || {}),
        openingTins: openTins,
        openingLiters: openLiters,
        receiptDate: stockMatrixRef.current?.[prodName]?.receiptDate || '',
        receiptTins: stockMatrixRef.current?.[prodName]?.receiptTins || 0,
        receiptLiters: stockMatrixRef.current?.[prodName]?.receiptLiters || 0
      }
    };
    stockMatrixRef.current = nextMatrix;
    setStockMatrix(nextMatrix);
    await persistStockMatrix(nextMatrix, selectedMonth, updatedProducts);

    // Un-remove if previously deleted (user-scoped)
    if (removedProducts.includes(prodName)) {
      const updatedRemoved = removedProducts.filter(p => p !== prodName);
      setRemovedProducts(updatedRemoved);
      try {
        const key = currentUser?.id ? `mypump_${currentUser.id}_lube_removed_products` : 'lube_removed_products';
        localStorage.setItem(key, JSON.stringify(updatedRemoved));
      } catch (err) {}
    }

    // 3. Reset form & close modal
    setShowAddModal(false);
    setNewProduct({
      name: '',
      volume: '1',
      unit: 'Liter',
      price: '380',
      openingTins: '0',
      openingLiters: '0'
    });

    showToast(`Added product "${prodName}" to Lubricants Register Matrix!`, 'success');
  };

  // Edit Product Row Handlers
  const handleOpenEditProduct = (prod) => {
    const rowStock = stockMatrix[prod.name] || {};
    const packVol = parseFloat(prod.packVolume ?? prod.volume) || 1.0;
    const openTins = parseFloat(rowStock.openingTins) || 0;
    const openLiters = rowStock.openingLiters !== undefined && rowStock.openingLiters !== '' ? (parseFloat(rowStock.openingLiters) || 0) : Number((openTins * packVol).toFixed(2));
    const recTins = parseFloat(rowStock.receiptTins) || 0;
    const recLiters = rowStock.receiptLiters !== undefined && rowStock.receiptLiters !== '' ? (parseFloat(rowStock.receiptLiters) || 0) : Number((recTins * packVol).toFixed(2));

    setEditingProduct({
      originalId: prod.id || prod.name,
      originalName: prod.name,
      name: prod.name || '',
      volume: String(packVol),
      unit: prod.unit || 'Liter',
      price: String(prod.price ?? 0),
      openingTins: String(openTins),
      openingLiters: String(openLiters),
      receiptTins: String(recTins),
      receiptLiters: String(recLiters),
      receiptDate: rowStock.receiptDate || ''
    });
  };

  const handleSaveEditProduct = async (e) => {
    if (e) e.preventDefault();
    if (!editingProduct || !editingProduct.name.trim()) {
      showToast('Please enter a product name', 'error');
      return;
    }

    const oldName = editingProduct.originalName;
    const newName = editingProduct.name.trim();
    const packVol = parseFloat(editingProduct.volume) || 1.0;
    const unitType = editingProduct.unit || 'Liter';
    const priceVal = parseFloat(editingProduct.price) || 0;
    const openTins = parseFloat(editingProduct.openingTins) || 0;
    const openLiters = editingProduct.openingLiters !== '' ? (parseFloat(editingProduct.openingLiters) || 0) : Number((openTins * packVol).toFixed(2));
    const recTins = parseFloat(editingProduct.receiptTins) || 0;
    const recLiters = editingProduct.receiptLiters !== '' ? (parseFloat(editingProduct.receiptLiters) || 0) : Number((recTins * packVol).toFixed(2));

    const nextProducts = (Array.isArray(lubricantProductsRef.current) ? lubricantProductsRef.current : []).map(item => {
      const matchId = editingProduct.originalId && item.id === editingProduct.originalId;
      const matchName = item.name && item.name.trim().toLowerCase() === oldName.trim().toLowerCase();
      if (!matchId && !matchName) return item;
      return {
        ...item,
        name: newName,
        unit: unitType,
        volume: packVol,
        packVolume: packVol,
        price: priceVal
      };
    });

    const updatedProducts = updateLubricantProducts(nextProducts) || nextProducts;

    const nextMatrix = { ...(stockMatrixRef.current || stockMatrix) };
    const existingRow = nextMatrix[oldName] || {};
    if (oldName !== newName) {
      delete nextMatrix[oldName];
    }
    nextMatrix[newName] = {
      ...existingRow,
      openingTins: openTins,
      openingLiters: openLiters,
      receiptDate: editingProduct.receiptDate || existingRow.receiptDate || '',
      receiptTins: recTins,
      receiptLiters: recLiters
    };

    stockMatrixRef.current = nextMatrix;
    setStockMatrix(nextMatrix);
    await persistStockMatrix(nextMatrix, selectedMonth, updatedProducts);
    setEditingProduct(null);
    showToast(`Updated "${newName}" and synced to Rojmel!`, 'success');
  };

  // Handle Delete Product Row from Register Matrix
  const handleDeleteProductRow = async (targetId, targetName) => {
    if (!window.confirm(`Are you sure you want to remove product row "${targetName}" from the register?`)) {
      return;
    }

    try {
      // 1. Add to user-scoped removed list
      const newRemoved = Array.from(new Set([...removedProducts, targetId, targetName]));
      setRemovedProducts(newRemoved);
      try {
        const key = currentUser?.id ? `mypump_${currentUser.id}_lube_removed_products` : 'lube_removed_products';
        localStorage.setItem(key, JSON.stringify(newRemoved));
      } catch (err) {
        console.error('Error saving removed products to local storage:', err);
      }

      // 2. Remove product from global productCatalog state & IndexedDB
      if (productCatalog && Array.isArray(productCatalog)) {
        const updatedCatalog = productCatalog.map(group => ({
          ...group,
          items: (group.items || []).filter(item => {
            const matchesId = targetId && item.id === targetId;
            const matchesName = item.name && item.name.trim().toLowerCase() === targetName.trim().toLowerCase();
            return !matchesId && !matchesName;
          })
        }));

        if (updateProductCatalog) {
          await updateProductCatalog(updatedCatalog);
        }
      }

      // 3. Remove from shared Lubricants master in AppContext first so persistStockMatrix uses the updated list
      const updatedProds = deleteLubricantProduct(targetId, targetName) || [];

      // 4. Clean up month stockMatrix for target product and persist atomically
      const updatedMatrix = { ...(stockMatrixRef.current || stockMatrix) };
      if (updatedMatrix[targetName]) {
        delete updatedMatrix[targetName];
        stockMatrixRef.current = updatedMatrix;
        setStockMatrix(updatedMatrix);
      }
      await persistStockMatrix(updatedMatrix, selectedMonth, updatedProds);

      // 5. Dispatch global event
      window.dispatchEvent(new Event('pump_product_catalog_updated'));
      window.dispatchEvent(new Event('lubricant_matrix_updated'));

      showToast(`Removed "${targetName}" from Lubricants Register Matrix`, 'success');
    } catch (err) {
      console.error('Error removing product row:', err);
      showToast('Error removing product row: ' + err.message, 'error');
    }
  };

  // Handle Export CSV (Monthly Matrix Spreadsheet)
  const handleExportCSV = () => {
    const headers = [
      'Product Name', 'Pack Volume',
      'Opening Stock (Tins)', 'Opening Stock (Liter)',
      'Receipt Date', 'Receipt Stock (Tins)', 'Receipt Stock (Liter)',
      ...daysArray.map(d => `Day ${d} Tins`),
      ...daysArray.map(d => `Day ${d} Liter`),
      'Closing Stock (Tins)', 'Closing Stock (Liter)',
      'Parchej / Total Purchases (Tins)'
    ];

    const rows = catalogProducts.map(prod => {
      const rowStock = stockMatrix[prod.name] || {};
      const packVol = parseFloat(prod.packVolume ?? prod.volume) || 1;
      const openingTins = parseFloat(rowStock.openingTins) || 0;
      const openingLiterNum = (rowStock.openingLiters !== undefined && rowStock.openingLiters !== null && rowStock.openingLiters !== '')
        ? (parseFloat(rowStock.openingLiters) || 0)
        : (openingTins * packVol);
      const openingLiter = openingLiterNum.toFixed(2);
      const receiptDate = rowStock.receiptDate || '';
      const receiptTins = parseFloat(rowStock.receiptTins) || 0;
      const receiptLiterNum = (rowStock.receiptLiters !== undefined && rowStock.receiptLiters !== null && rowStock.receiptLiters !== '')
        ? (parseFloat(rowStock.receiptLiters) || 0)
        : (receiptTins * packVol);
      const receiptLiter = receiptLiterNum.toFixed(2);

      let rowTins = 0;
      let rowLiter = 0;

      const dayTinsCols = daysArray.map(d => {
        const cell = dailySalesMap[prod.name]?.[d];
        const tins = cell?.tins !== undefined ? cell.tins : (cell?.soldQty || 0);
        rowTins += tins;
        return tins;
      });

      const dayLiterCols = daysArray.map(d => {
        const cell = dailySalesMap[prod.name]?.[d];
        const tins = cell?.tins !== undefined ? cell.tins : (cell?.soldQty || 0);
        const liters = cell?.liters !== undefined ? cell.liters : (cell?.totalVolume || (tins * packVol));
        rowLiter += liters;
        return liters.toFixed(2);
      });

      const closingTins = openingTins + receiptTins - rowTins;
      const closingLiter = (openingLiterNum + receiptLiterNum - rowLiter).toFixed(2);

      return [
        `"${prod.name.replace(/"/g, '""')}"`,
        `"${prod.volume}L"`,
        openingTins, openingLiter,
        receiptDate, receiptTins, receiptLiter,
        ...dayTinsCols,
        ...dayLiterCols,
        closingTins, closingLiter,
        receiptTins
      ];
    });

    const csvContent = [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `LUBRICANTS_MONTHLY_REGISTER_${selectedMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Exported Monthly Lubricant Register Matrix to CSV', 'success');
  };

  const handlePrintPDF = () => {
    window.print();
  };

  // Add Manual Entry Submit
  const handleAddManualSubmit = async (e) => {
    e.preventDefault();
    if (!newEntry.productName) {
      showToast('Please select or enter a product name', 'error');
      return;
    }

    const qty = parseFloat(newEntry.soldQty) || 0;
    const price = parseFloat(newEntry.unitPrice) || 0;
    const vol = parseFloat(newEntry.litreVolume) || 0;
    const total = calculateLubricantRowTotal({ litreVolume: vol, soldQty: qty, unitPrice: price });

    const record = {
      date: newEntry.date || selectedDate,
      productName: newEntry.productName,
      litreVolume: vol,
      soldQty: qty,
      unitPrice: price,
      totalSaleAmount: total,
      entrySource: 'manual',
      updatedAt: new Date().toISOString()
    };

    try {
      const newId = await db.lubricants.add(record);
      setLubeSalesRecords(prev => [...prev, { ...record, id: newId }]);
      setShowAddModal(false);
      showToast(`Added manual lube sale entry for ${record.productName}`, 'success');
    } catch (err) {
      showToast('Error adding record: ' + err.message, 'error');
    }
  };

  return (
    <div className="p-4 space-y-3.5 font-sans bg-[#E0F2FE]/45 min-h-screen text-slate-900">
      {/* MINIMAL TOP CONTROL STRIP */}
      <div className="card-header-dark bg-[#0B2545] border border-[#163A63] rounded-2xl p-3 shadow-sm flex flex-wrap items-center justify-between gap-3 text-white">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-[#10325C] text-[#38BDF8] border border-[#1E4B80]">
            <Droplet className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-xs font-bold text-white uppercase tracking-wide flex items-center gap-2">
              <span>Monthly Lubricants Stock & Sales Register Matrix</span>
            </h1>
            <p className="text-[11px] text-[#BAE6FD] font-medium">
              Monthly ledger tracking opening stock, daily sales (Days 1–{daysInMonth}), and closing inventory.
            </p>
          </div>
        </div>

        {/* Right Top Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* ERP CTA Action Button */}
          <button type="button"
            onClick={() => {
              setModalTab('product');
              setShowAddModal(true);
            }}
            className="btn-save-cta"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ Add New Product Row</span>
          </button>

          <button type="button"
            onClick={handleExportCSV}
            className="bg-[#10325C] hover:bg-[#164075] border border-[#1E4B80] text-white font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
            title="Export Monthly Register Matrix to CSV"
          >
            <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>


      {/* FILTER STRIP: Month Picker & Search */}
      <div className="bg-white border border-sky-200/80 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs" data-ignore-dirty="true">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
          <Calendar className="w-4 h-4 text-[#0284C7]" />
          <span>Select Month:</span>
          <input
            type="month"
            data-ignore-dirty="true"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-900 outline-none focus:border-[#0284C7] cursor-pointer"
          />
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            data-ignore-dirty="true"
            placeholder="Search product name..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-56 md:w-72 bg-slate-50 border border-slate-300 rounded-xl pl-8 pr-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-[#0284C7] focus:bg-white transition-all"
          />
        </div>
      </div>

      {/* EXCEL-STYLE MONTHLY LUBRICANT REGISTER SPREADSHEET MATRIX */}
      <div className="bg-white rounded-2xl border border-sky-200/80 shadow-sm overflow-hidden" data-grid-container>
        <div className="card-header-dark p-3 bg-[#0B2545] border-b border-[#163A63] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#38BDF8]" />
            <h2 className="text-xs font-black uppercase text-white tracking-wider">
              MONTHLY LUBRICANTS SPREADSHEET MATRIX ({selectedMonth})
            </h2>
          </div>
          <span className="text-[10px] font-mono font-bold text-[#38BDF8] bg-[#10325C] border border-[#1E4B80] px-2.5 py-0.5 rounded-full">
            {daysInMonth} Days Matrix
          </span>
        </div>

        <div className="overflow-x-auto max-h-[calc(100vh-280px)]">
          <table className="w-full text-left text-xs border-collapse font-mono select-text">
            <thead>
              {/* Multi-Tier Header Tier 1 */}
              <tr className="bg-slate-100 text-slate-800 font-extrabold uppercase text-[10px] border-b border-slate-300">
                <th rowSpan={2} className="bg-sky-100 border border-slate-300 text-slate-900 font-black p-2.5 sticky left-0 z-30 min-w-[200px] text-left shadow-sm">
                  Product Name
                </th>
                <th colSpan={2} className="bg-amber-100 border border-slate-300 text-amber-900 font-black p-1.5 text-center text-xs">
                  Opening Stock
                </th>
                <th colSpan={3} className="bg-blue-100 border border-slate-300 text-blue-900 font-black p-1.5 text-center text-xs">
                  Receipt Stock
                </th>
                {daysArray.map(day => (
                  <th key={day} colSpan={2} className="bg-slate-100 border border-slate-300 text-slate-800 font-black p-1 text-center text-xs min-w-[75px]">
                    Day {day}
                  </th>
                ))}
                <th colSpan={2} className="bg-rose-100 border border-slate-300 text-rose-900 font-black p-1.5 text-center text-xs">
                  Closing Stock
                </th>
                <th rowSpan={2} className="bg-amber-100 border border-slate-300 text-slate-900 font-black p-2 text-center text-xs min-w-[90px]">
                  Parchej / Total Pur.
                </th>
              </tr>

              {/* Multi-Tier Header Tier 2 */}
              <tr className="bg-slate-200 text-slate-700 font-bold uppercase text-[9px] border-b border-slate-300">
                {/* Opening Sub-headers */}
                <th className="bg-amber-50 border border-slate-300 text-amber-900 p-1 text-center font-black">Tins</th>
                <th className="bg-amber-50 border border-slate-300 text-amber-900 p-1 text-center font-black">Liter</th>

                {/* Receipt Sub-headers */}
                <th className="bg-blue-50 border border-slate-300 text-blue-900 p-1 text-center font-black">Date</th>
                <th className="bg-blue-50 border border-slate-300 text-blue-900 p-1 text-center font-black">Tins</th>
                <th className="bg-blue-50 border border-slate-300 text-blue-900 p-1 text-center font-black">Liter</th>

                {/* Days 1..N Sub-headers */}
                {daysArray.map(day => (
                  <React.Fragment key={day}>
                    <th className="bg-slate-50 border border-slate-300 text-slate-700 p-1 text-center font-bold">Tins</th>
                    <th className="bg-slate-50 border border-slate-300 text-slate-700 p-1 text-center font-bold">Liter</th>
                  </React.Fragment>
                ))}

                {/* Closing Sub-headers */}
                <th className="bg-rose-50 border border-slate-300 text-rose-900 p-1 text-center font-black">Tins</th>
                <th className="bg-rose-50 border border-slate-300 text-rose-900 p-1 text-center font-black">Liter</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 font-semibold font-mono text-xs">
              {loading ? (
                <tr>
                  <td colSpan={10 + daysArray.length * 2} className="p-8 text-center text-slate-400 font-bold">
                    Loading Lubricants Monthly Register...
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={10 + daysArray.length * 2} className="p-8 text-center text-slate-400 font-bold">
                    {searchTerm.trim()
                      ? `No products found matching "${searchTerm}"`
                      : 'No lubricant products added yet. Click "+ Add New Product Row" to add your station lubricants.'}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((prod) => {
                  const rowStock = stockMatrix[prod.name] || {};
                  const packVol = parseFloat(prod.packVolume ?? prod.volume) || 1;

                  const rawOpeningTins = rowStock.openingTins;
                  const openingTinsNum = parseFloat(rawOpeningTins) || 0;
                  const openingLiterNum = (rowStock.openingLiters !== undefined && rowStock.openingLiters !== null && rowStock.openingLiters !== '')
                    ? (parseFloat(rowStock.openingLiters) || 0)
                    : Number((openingTinsNum * packVol).toFixed(2));

                  const receiptDate = rowStock.receiptDate || '';
                  const rawReceiptTins = rowStock.receiptTins;
                  const receiptTinsNum = parseFloat(rawReceiptTins) || 0;
                  const receiptLiterNum = (rowStock.receiptLiters !== undefined && rowStock.receiptLiters !== null && rowStock.receiptLiters !== '')
                    ? (parseFloat(rowStock.receiptLiters) || 0)
                    : Number((receiptTinsNum * packVol).toFixed(2));

                  let rowTotalTins = 0;
                  let rowTotalLiter = 0;

                  return (
                    <tr key={prod.id || prod.name} className="grid-row bg-white hover:bg-amber-50/40 transition-colors group">
                      {/* Sticky Product Name Column */}
                      <td className="grid-cell p-2 font-bold text-slate-900 sticky left-0 bg-white shadow-sm z-20 font-sans border border-slate-300 group-hover:bg-amber-50/90 transition-colors">
                        <div className="flex items-center justify-between gap-1.5 min-w-[170px]">
                          <div className="flex items-center gap-1.5 truncate">
                            <span className="truncate max-w-[120px] text-xs font-bold text-slate-900" title={prod.name}>
                              {prod.name}
                            </span>
                            <span className="text-[10px] text-blue-700 font-mono font-bold bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 shrink-0">
                              {packVol}L
                            </span>
                          </div>

                          {/* Edit & Delete Row Actions */}
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              title={`Edit ${prod.name}`}
                              onClick={() => handleOpenEditProduct(prod)}
                              className="p-1 rounded-lg text-slate-400 hover:text-[#0284C7] hover:bg-sky-50 transition-all cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title={`Delete ${prod.name} from register`}
                              onClick={() => handleDeleteProductRow(prod.id || prod.name, prod.name)}
                              className="p-1 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 opacity-60 group-hover:opacity-100 transition-all cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </td>

                      {/* Opening Stock (Editable Inputs) */}
                      <td className="grid-cell p-1 text-center border border-slate-300 bg-amber-50/30">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={rawOpeningTins === 0 || rawOpeningTins === undefined || rawOpeningTins === null ? '' : rawOpeningTins}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const tins = parseFloat(raw) || 0;
                            updateStockMatrix(prod.name, {
                              openingTins: raw === '' ? '' : raw,
                              openingLiters: Number((tins * packVol).toFixed(2))
                            });
                          }}
                          onBlur={(e) => {
                            const tins = parseFloat(e.target.value) || 0;
                            updateStockMatrix(prod.name, {
                              openingTins: tins
                            });
                          }}
                          className="w-16 text-center bg-white border border-amber-300 rounded px-1 py-0.5 font-mono text-xs font-bold text-amber-900 outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-400"
                          placeholder="0"
                        />
                      </td>
                      <td className="grid-cell p-1 text-right border border-slate-300 font-bold text-amber-800 bg-amber-50/30 tabular-nums">
                        <div className="flex items-center justify-end gap-0.5">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={
                              rowStock.openingLiters === 0 || rowStock.openingLiters === '' || rowStock.openingLiters === undefined || rowStock.openingLiters === null
                                ? (openingTinsNum > 0 ? openingLiterNum : '')
                                : rowStock.openingLiters
                            }
                            onChange={(e) => {
                              const raw = e.target.value;
                              updateStockMatrix(prod.name, {
                                openingLiters: raw === '' ? '' : raw
                              });
                            }}
                            onBlur={(e) => {
                              const raw = e.target.value;
                              const lit = raw === '' ? Number((openingTinsNum * packVol).toFixed(2)) : (parseFloat(raw) || 0);
                              updateStockMatrix(prod.name, {
                                openingLiters: Number(lit.toFixed(2))
                              });
                            }}
                            className="w-16 text-right bg-white border border-amber-200 rounded px-1 py-0.5 font-mono text-xs font-bold text-amber-800 outline-none focus:border-amber-500 tabular-nums"
                            placeholder="0.00"
                          />
                          <span className="text-[10px] text-amber-700 font-bold">L</span>
                        </div>
                      </td>

                      {/* Receipt Stock (Editable Inputs) */}
                      <td className="grid-cell p-1 text-center border border-slate-300 bg-blue-50/30">
                        <input
                          type="text"
                          value={receiptDate}
                          onChange={(e) => updateStockMatrix(prod.name, 'receiptDate', e.target.value)}
                          className="w-14 text-center bg-white border border-slate-300 rounded px-1 py-0.5 font-mono text-[10px] font-bold text-slate-800 outline-none focus:border-blue-500"
                          placeholder="DD/MM"
                        />
                      </td>
                      <td className="grid-cell p-1 text-center border border-slate-300 bg-blue-50/30">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={rawReceiptTins === 0 || rawReceiptTins === undefined || rawReceiptTins === null ? '' : rawReceiptTins}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const tins = parseFloat(raw) || 0;
                            updateStockMatrix(prod.name, {
                              receiptTins: raw === '' ? '' : raw,
                              receiptLiters: Number((tins * packVol).toFixed(2))
                            });
                          }}
                          onBlur={(e) => {
                            const tins = parseFloat(e.target.value) || 0;
                            updateStockMatrix(prod.name, {
                              receiptTins: tins
                            });
                          }}
                          className="w-16 text-center bg-white border border-blue-300 rounded px-1 py-0.5 font-mono text-xs font-bold text-blue-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-400"
                          placeholder="0"
                        />
                      </td>
                      <td className="grid-cell p-1 text-right border border-slate-300 font-bold text-blue-800 bg-blue-50/30 tabular-nums">
                        <div className="flex items-center justify-end gap-0.5">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={
                              rowStock.receiptLiters === 0 || rowStock.receiptLiters === '' || rowStock.receiptLiters === undefined || rowStock.receiptLiters === null
                                ? (receiptTinsNum > 0 ? receiptLiterNum : '')
                                : rowStock.receiptLiters
                            }
                            onChange={(e) => {
                              const raw = e.target.value;
                              updateStockMatrix(prod.name, {
                                receiptLiters: raw === '' ? '' : raw
                              });
                            }}
                            onBlur={(e) => {
                              const raw = e.target.value;
                              const lit = raw === '' ? Number((receiptTinsNum * packVol).toFixed(2)) : (parseFloat(raw) || 0);
                              updateStockMatrix(prod.name, {
                                receiptLiters: Number(lit.toFixed(2))
                              });
                            }}
                            className="w-16 text-right bg-white border border-blue-200 rounded px-1 py-0.5 font-mono text-xs font-bold text-blue-800 outline-none focus:border-blue-500 tabular-nums"
                            placeholder="0.00"
                          />
                          <span className="text-[10px] text-blue-700 font-bold">L</span>
                        </div>
                      </td>

                      {/* Day-wise Matrix (Days 1 to N) */}
                      {daysArray.map(day => {
                        const daySales = dailySalesMap[prod.name]?.[day];
                        const tins = daySales?.tins !== undefined ? daySales.tins : (daySales?.soldQty || 0);
                        const liters = daySales?.liters !== undefined ? daySales.liters : (daySales?.totalVolume || (tins * packVol));
                        rowTotalTins += tins;
                        rowTotalLiter += liters;

                        const hasSales = tins > 0 || liters > 0;

                        return (
                          <React.Fragment key={day}>
                            <td className={`grid-cell p-1 text-center border border-slate-300 font-bold tabular-nums ${hasSales ? 'bg-amber-100/60 text-amber-950 font-black' : 'text-slate-400'}`}>
                              {tins || '-'}
                            </td>
                            <td className={`grid-cell p-1 text-right border border-slate-300 font-bold tabular-nums ${hasSales ? 'bg-blue-100/60 text-blue-950 font-black' : 'text-slate-400'}`}>
                              {hasSales ? `${liters.toFixed(2)}` : '-'}
                            </td>
                          </React.Fragment>
                        );
                      })}

                      {/* Closing Stock */}
                      {(() => {
                        const closingTins = Number((openingTinsNum + receiptTinsNum - rowTotalTins).toFixed(2));
                        const closingLiter = Number((openingLiterNum + receiptLiterNum - rowTotalLiter).toFixed(2));
                        const isNegative = closingTins < 0;

                        return (
                          <>
                            <td className={`grid-cell p-1 text-center border border-slate-300 font-black tabular-nums ${isNegative ? 'bg-rose-100 text-rose-700' : 'bg-rose-50 text-rose-900'}`}>
                              {closingTins}
                            </td>
                            <td className={`grid-cell p-1 text-right border border-slate-300 font-black tabular-nums ${isNegative ? 'bg-rose-100 text-rose-700' : 'bg-rose-50 text-rose-900'}`}>
                              {closingLiter} L
                            </td>
                          </>
                        );
                      })()}

                      {/* Parchej / Total Purchases */}
                      <td className="grid-cell p-1 text-center border border-slate-300 font-black text-slate-900 bg-amber-50/60 tabular-nums">
                        {receiptTinsNum} Pcs
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Matrix Column Footer Totals */}
            <tfoot className="bg-slate-200 text-slate-900 font-extrabold border-t-2 border-slate-400">
              <tr className="bg-slate-200 text-xs font-mono">
                <td className="p-2 sticky left-0 z-20 bg-slate-200 border border-slate-300 font-black text-slate-900 uppercase">
                  TOTAL MATRIX
                </td>
                <td className="p-1 text-center border border-slate-300 font-black text-amber-950">
                  {columnTotals.openingTinsTotal}
                </td>
                <td className="p-1 text-right border border-slate-300 font-black text-amber-950 tabular-nums">
                  {columnTotals.openingLitersTotal.toFixed(2)} L
                </td>
                <td className="p-1 text-center border border-slate-300 text-slate-400 font-normal">
                  -
                </td>
                <td className="p-1 text-center border border-slate-300 font-black text-blue-950">
                  {columnTotals.receiptTinsTotal}
                </td>
                <td className="p-1 text-right border border-slate-300 font-black text-blue-950 tabular-nums">
                  {columnTotals.receiptLitersTotal.toFixed(2)} L
                </td>
                {daysArray.map(day => (
                  <React.Fragment key={day}>
                    <td className="p-1 text-center border border-slate-300 font-black text-slate-900">
                      {columnTotals.dayTotals[day]?.tins || 0}
                    </td>
                    <td className="p-1 text-right border border-slate-300 font-black text-slate-900 tabular-nums">
                      {(columnTotals.dayTotals[day]?.liters || 0).toFixed(2)}
                    </td>
                  </React.Fragment>
                ))}
                <td className="p-1 text-center border border-slate-300 font-black text-rose-950">
                  {columnTotals.closingTinsTotal}
                </td>
                <td className="p-1 text-right border border-slate-300 font-black text-rose-950 tabular-nums">
                  {columnTotals.closingLitersTotal.toFixed(2)} L
                </td>
                <td className="p-1 text-center border border-slate-300 font-black text-slate-950">
                  {columnTotals.purchaseTinsTotal} Pcs
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* MODAL: ADD NEW PRODUCT TO REGISTER */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-5 animate-scaleUp">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Droplet className="w-5 h-5 text-orange-600" />
                <h3 className="font-black text-base text-slate-900 flex items-center gap-1.5">
                  <span>🛢️ Add New Product to Register</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold p-1 rounded-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Navigation Tabs */}
            <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
              <button
                type="button"
                onClick={() => setModalTab('product')}
                className={`text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer transition-all ${modalTab === 'product' ? 'bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] text-white shadow-sm' : 'bg-slate-100 text-slate-600'}`}
              >
                Add New Product Row
              </button>
              <button
                type="button"
                onClick={() => setModalTab('entry')}
                className={`text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer transition-all ${modalTab === 'entry' ? 'bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] text-white shadow-sm' : 'bg-slate-100 text-slate-600'}`}
              >
                Manual Daily Sales Entry
              </button>
            </div>

            {/* TAB 1: NEW PRODUCT DEFINITION FORM */}
            {modalTab === 'product' && (
              <form onSubmit={(e) => { e.preventDefault(); handleSaveNewProductRow(e); }} className="space-y-4 font-sans">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1">PRODUCT NAME</label>
                  <input
                    type="text"
                    placeholder="e.g. Servo 4T, 2T Pouch, Multi Grade"
                    value={newProduct.name}
                    onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold text-slate-900 focus:border-orange-500 focus:ring-1 focus:ring-orange-500 outline-none"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1">PACK SIZE / VOLUME</label>
                    <input
                      type="number"
                      step="any"
                      placeholder="e.g. 1, 0.5, 0.04"
                      value={newProduct.volume}
                      onChange={(e) => {
                        const volStr = e.target.value;
                        const volNum = parseFloat(volStr) || 1;
                        const openTinsNum = parseFloat(newProduct.openingTins) || 0;
                        setNewProduct({
                          ...newProduct,
                          volume: volStr,
                          openingLiters: (openTinsNum * volNum).toFixed(2)
                        });
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 outline-none focus:border-orange-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600 block mb-1">UNIT</label>
                    <select
                      value={newProduct.unit}
                      onChange={(e) => setNewProduct({ ...newProduct, unit: e.target.value })}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-orange-500 cursor-pointer"
                    >
                      <option value="Liter">Liter (L)</option>
                      <option value="ml">Milliliter (ml)</option>
                      <option value="Kg">Kilogram (Kg)</option>
                      <option value="Tins/Pcs">Tins/Pcs</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1">DEFAULT SELLING RATE (₹)</label>
                  <input
                    type="number"
                    step="any"
                    placeholder="e.g. 380"
                    value={newProduct.price}
                    onChange={(e) => setNewProduct({ ...newProduct, price: e.target.value })}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 outline-none focus:border-orange-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div>
                    <label className="text-xs font-bold text-amber-800 block mb-1">OPENING TINS / PCS</label>
                    <input
                      type="number"
                      placeholder="0"
                      value={newProduct.openingTins}
                      onChange={(e) => {
                        const tinsStr = e.target.value;
                        const tinsNum = parseFloat(tinsStr) || 0;
                        const volNum = parseFloat(newProduct.volume) || 1;
                        setNewProduct({
                          ...newProduct,
                          openingTins: tinsStr,
                          openingLiters: (tinsNum * volNum).toFixed(2)
                        });
                      }}
                      className="w-full bg-white border border-amber-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-amber-800 block mb-1">OPENING LITERS</label>
                    <input
                      type="number"
                      step="any"
                      placeholder="0.00"
                      value={newProduct.openingLiters}
                      onChange={(e) => setNewProduct({ ...newProduct, openingLiters: e.target.value })}
                      className="w-full bg-white border border-amber-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] rounded-xl shadow-md cursor-pointer transition-all active:scale-95"
                  >
                    Add Product Row
                  </button>
                </div>
              </form>
            )}

            {/* TAB 2: MANUAL DAILY SALES ENTRY FORM */}
            {modalTab === 'entry' && (
              <form onSubmit={(e) => { e.preventDefault(); handleAddManualSubmit(e); }} className="space-y-4 font-sans">
                <div>
                  <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">Transaction Date</label>
                  <input
                    type="date"
                    value={newEntry.date}
                    onChange={(e) => setNewEntry({ ...newEntry, date: e.target.value })}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 outline-none focus:border-orange-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">Product Name</label>
                  <select
                    value={newEntry.productName}
                    onChange={(e) => {
                      const pName = e.target.value;
                      const match = catalogProducts.find(p => p.name === pName);
                      const vol = match?.volume || 1.0;
                      const price = match?.price || 0;
                      const qty = parseFloat(newEntry.soldQty) || 1;
                      setNewEntry({
                        ...newEntry,
                        productName: pName,
                        litreVolume: vol,
                        unitPrice: price,
                        totalSaleAmount: calculateLubricantRowTotal({ litreVolume: vol, soldQty: qty, unitPrice: price })
                      });
                    }}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-orange-500 cursor-pointer"
                  >
                    {catalogProducts.map(p => (
                      <option key={p.id || p.name} value={p.name}>{p.name} ({p.volume}L)</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">Litre / Volume (L)</label>
                    <NumericInput
                      step="0.001"
                      value={newEntry.litreVolume}
                      onChange={(val) => setNewEntry({ ...newEntry, litreVolume: val })}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold text-sm text-blue-700 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">Sold Qty (Pcs)</label>
                    <NumericInput
                      value={newEntry.soldQty}
                      onChange={(val) => {
                        const qty = parseFloat(val) || 0;
                        const price = parseFloat(newEntry.unitPrice) || 0;
                        const vol = parseFloat(newEntry.litreVolume) || 0;
                        setNewEntry({
                          ...newEntry,
                          soldQty: val,
                          totalSaleAmount: calculateLubricantRowTotal({ litreVolume: vol, soldQty: qty, unitPrice: price })
                        });
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold text-sm text-amber-700 outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">Unit Price (₹)</label>
                    <NumericInput
                      step="0.01"
                      value={newEntry.unitPrice}
                      onChange={(val) => {
                        const price = parseFloat(val) || 0;
                        const qty = parseFloat(newEntry.soldQty) || 0;
                        const vol = parseFloat(newEntry.litreVolume) || 0;
                        setNewEntry({
                          ...newEntry,
                          unitPrice: val,
                          totalSaleAmount: calculateLubricantRowTotal({ litreVolume: vol, soldQty: qty, unitPrice: price })
                        });
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold text-sm text-slate-900 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-extrabold uppercase text-slate-600 mb-1">Total Sale Amount (₹)</label>
                    <NumericInput
                      step="0.01"
                      value={newEntry.totalSaleAmount}
                      onChange={(val) => setNewEntry({ ...newEntry, totalSaleAmount: val })}
                      className="w-full bg-emerald-50 border border-emerald-300 rounded-xl px-3 py-2 font-mono font-bold text-sm text-emerald-700 outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] hover:from-[#0369A1] hover:to-[#0284C7] text-white font-bold text-xs shadow-md cursor-pointer"
                  >
                    Save Entry
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL: EDIT LUBRICANT PRODUCT */}
      {editingProduct && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white border border-sky-200 rounded-2xl overflow-hidden w-full max-w-md shadow-2xl">
            <div className="bg-[#0B2545] px-5 py-3.5 flex items-center justify-between border-b border-[#163A63]">
              <div className="flex items-center gap-2 text-white">
                <Pencil className="w-4 h-4 text-[#38BDF8]" />
                <h3 className="text-sm font-bold tracking-wide">Edit Lubricant Product</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="text-sky-200 hover:text-white text-lg font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveEditProduct} className="p-5 space-y-3.5 font-sans">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">PRODUCT NAME *</label>
                <input
                  type="text"
                  required
                  value={editingProduct.name}
                  onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold text-slate-900 focus:border-[#0284C7] outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">PACK VOLUME (L)</label>
                  <input
                    type="number"
                    step="any"
                    value={editingProduct.volume}
                    onChange={(e) => {
                      const volStr = e.target.value;
                      const volNum = parseFloat(volStr) || 1;
                      const openTinsNum = parseFloat(editingProduct.openingTins) || 0;
                      const recTinsNum = parseFloat(editingProduct.receiptTins) || 0;
                      setEditingProduct({
                        ...editingProduct,
                        volume: volStr,
                        openingLiters: (openTinsNum * volNum).toFixed(2),
                        receiptLiters: (recTinsNum * volNum).toFixed(2)
                      });
                    }}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 outline-none focus:border-[#0284C7]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">UNIT</label>
                  <select
                    value={editingProduct.unit}
                    onChange={(e) => setEditingProduct({ ...editingProduct, unit: e.target.value })}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-[#0284C7] cursor-pointer"
                  >
                    <option value="Liter">Liter (L)</option>
                    <option value="ml">Milliliter (ml)</option>
                    <option value="Kg">Kilogram (Kg)</option>
                    <option value="Tins/Pcs">Tins/Pcs</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">UNIT PRICE (₹ PER TIN / PACK)</label>
                <input
                  type="number"
                  step="any"
                  value={editingProduct.price}
                  onChange={(e) => setEditingProduct({ ...editingProduct, price: e.target.value })}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 outline-none focus:border-[#0284C7]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 bg-amber-50/50 p-3 rounded-xl border border-amber-200">
                <div>
                  <label className="text-[11px] font-bold text-amber-900 block mb-1">OPENING TINS</label>
                  <input
                    type="number"
                    step="any"
                    value={editingProduct.openingTins}
                    onChange={(e) => {
                      const tinsStr = e.target.value;
                      const tinsNum = parseFloat(tinsStr) || 0;
                      const volNum = parseFloat(editingProduct.volume) || 1;
                      setEditingProduct({
                        ...editingProduct,
                        openingTins: tinsStr,
                        openingLiters: (tinsNum * volNum).toFixed(2)
                      });
                    }}
                    className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-amber-900 block mb-1">OPENING LITRES</label>
                  <input
                    type="number"
                    step="any"
                    value={editingProduct.openingLiters}
                    onChange={(e) => setEditingProduct({ ...editingProduct, openingLiters: e.target.value })}
                    className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-sky-50/60 p-3 rounded-xl border border-sky-200">
                <div>
                  <label className="text-[11px] font-bold text-sky-900 block mb-1">RECEIPT TINS</label>
                  <input
                    type="number"
                    step="any"
                    value={editingProduct.receiptTins}
                    onChange={(e) => {
                      const tinsStr = e.target.value;
                      const tinsNum = parseFloat(tinsStr) || 0;
                      const volNum = parseFloat(editingProduct.volume) || 1;
                      setEditingProduct({
                        ...editingProduct,
                        receiptTins: tinsStr,
                        receiptLiters: (tinsNum * volNum).toFixed(2)
                      });
                    }}
                    className="w-full bg-white border border-sky-300 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 outline-none focus:border-[#0284C7]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-sky-900 block mb-1">RECEIPT LITRES</label>
                  <input
                    type="number"
                    step="any"
                    value={editingProduct.receiptLiters}
                    onChange={(e) => setEditingProduct({ ...editingProduct, receiptLiters: e.target.value })}
                    className="w-full bg-white border border-sky-300 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 outline-none focus:border-[#0284C7]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingProduct(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold text-xs shadow-sm cursor-pointer flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
