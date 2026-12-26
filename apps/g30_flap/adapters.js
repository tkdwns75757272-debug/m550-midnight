'use strict';
// This app supports exactly one existing two-DME configuration. No tune,
// single-bank or simulated fallback can turn a blocked request into a success.
const {DME, DME2, knownTwin} = require('./diaglink');
const addresses = [DME, DME2];

function supports(unit, i) {
    return !!unit && unit.addr === addresses[i] && (unit.el === true || unit.ger === true);
}

function matches(ident, link) {
    return !!(link && link.available && ident && ident.epoch === link.epoch &&
        ident.twin === true && knownTwin(ident.sgbdIndex) && ident.present === true &&
        Array.isArray(ident.units) && ident.units.length === 2 &&
        supports(ident.units[0], 0) && supports(ident.units[1], 1));
}

function banks(ident) {
    return addresses.map((_,i) => ({
        present:supports(ident && ident.units && ident.units[i], i),
        accepted:null, commandedPct:null, released:null
    }));
}

module.exports = {matches, banks};
