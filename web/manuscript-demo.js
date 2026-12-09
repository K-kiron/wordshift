(function (root) {
  'use strict';

  // The Full versions use the workspace word counter (including hyphenated compounds).
  const sections = [
    {
      title: 'Clinical Problem',
      cards: [
        {
          label: '14-day stroke MRI delays',
          variants: [
            'Surging hospital neuroimaging volumes cause dangerous 14-day acute stroke MRI delays for urgent patients awaiting specialist review.',
            'Across overburdened stroke centers, rapidly surging hospital neuroimaging volumes routinely cause dangerous 14-day acute stroke MRI delays for vulnerable patients awaiting review.',
            'Across overburdened regional stroke centers, rapidly surging hospital neuroimaging volumes routinely create dangerous 14-day acute stroke MRI delays for vulnerable patients awaiting specialist diagnostic review.',
            'Across overburdened regional stroke centers, it is widely documented that surging hospital neuroimaging volumes routinely create dangerous 14-day acute stroke MRI delays for vulnerable patients awaiting specialist diagnostic review, worsening outcomes.'
          ]
        },
        {
          label: '68% rural specialist shortage',
          variants: [
            'National audits show 68% of rural hospitals lack on-site neuroradiologists, forcing costly emergency transfers.',
            'Furthermore, workforce audits show 68% of rural hospitals lack on-site neuroradiologists, forcing remote emergency departments to arrange costly inter-hospital transfers.',
            'Furthermore, national workforce audits reveal that 68% of rural hospitals currently lack on-site neuroradiologists, forcing remote emergency departments to arrange costly inter-hospital neurological transfers.',
            'Furthermore, national clinical workforce audits reveal that 68% of rural hospitals lack on-site neuroradiologists, forcing northern emergency departments to arrange costly inter-hospital transfers for unscreened neurological cases.'
          ]
        },
        {
          label: 'Legacy FIFO queue ordering',
          priority: 'optional',
          variants: [
            'Existing radiology worklists use rigid first-in-first-out timestamps rather than lesion severity, burying hemorrhages.',
            'Unfortunately, existing radiology worklists rely on legacy first-in-first-out arrival timestamps rather than lesion severity, burying silent brain hemorrhages.',
            'Unfortunately, existing radiology worklists still rely on legacy first-in-first-out queue ordering based on arrival timestamps rather than lesion severity, burying silent hemorrhages.',
            'Unfortunately, existing radiology worklists rely on rigid legacy first-in-first-out queue ordering based on scan arrival timestamps rather than lesion severity, burying silent brain hemorrhages.'
          ]
        }
      ]
    },
    {
      title: 'Graph Method',
      cards: [
        {
          label: '3D vision-graph transformer',
          variants: [
            'We propose an interpretable 3D vision-graph transformer fusing volumetric brain MRI with triage notes for severity ranking.',
            'To resolve this, we propose an interpretable 3D vision-graph transformer fusing volumetric multi-sequence brain MRI scans with emergency triage notes for instant ranking.',
            'To resolve this bottleneck, we propose an interpretable 3D vision-graph transformer architecture fusing volumetric multi-sequence brain MRI scans with unstructured triage notes for instant severity ranking.',
            'To resolve this bottleneck, we propose an interpretable 3D vision-graph transformer architecture that fuses volumetric multi-sequence brain MRI scans with unstructured emergency triage notes for severity ranking.'
          ]
        },
        {
          label: 'Privacy-preserving federated training',
          variants: [
            'Decentralized privacy-preserving federated training updates shared parameters across hospitals without exporting patient imaging records.',
            'Crucially, decentralized privacy-preserving federated training updates shared diagnostic parameters across institutions without exporting sensitive imaging records outside hospital firewalls.',
            'Crucially, our decentralized privacy-preserving federated training protocol updates shared diagnostic parameters across institutions without exporting sensitive patient imaging records outside local hospital firewalls.',
            'Crucially, our decentralized privacy-preserving federated training protocol updates shared diagnostic parameters securely across participating institutions without exporting sensitive patient imaging records outside protected local hospital security firewalls.'
          ]
        },
        {
          label: 'Anatomical token pruning',
          priority: 'optional',
          variants: [
            'Uncertainty-guided anatomical token pruning across background voxels eliminates redundant attention on standard clinical workstations.',
            'Additionally, uncertainty-guided anatomical token pruning across healthy background voxels eliminates redundant spatial attention computations on standard clinical workstation hardware.',
            'Additionally, introducing uncertainty-guided anatomical token pruning across healthy background voxels eliminates redundant spatial attention computations on modest standard clinical workstation hardware.',
            'Additionally, by introducing uncertainty-guided anatomical token pruning across healthy background tissue voxels, our pipeline eliminates redundant spatial attention computations on standard clinical workstation hardware.'
          ]
        }
      ]
    },
    {
      title: 'Validation',
      cards: [
        {
          label: '94.2% sensitivity across 1,240 scans',
          variants: [
            'Across three hospitals and 1,240 clinical scans, our prototype achieved 94.2% lesion sensitivity, outperforming convolutional baselines across scanner vendors.',
            'In multi-center retrospective evaluations spanning three hospitals and 1,240 clinical scans, our prototype achieved 94.2% lesion sensitivity while outperforming convolutional baselines across scanner vendors.',
            'In preliminary multi-center evaluations spanning three teaching hospitals and 1,240 clinical scans, our prototype consistently achieved 94.2% lesion sensitivity while outperforming convolutional baselines across commercial scanner vendors.',
            'In preliminary multi-center retrospective evaluations spanning three teaching hospitals and 1,240 clinical scans, our prototype achieved 94.2% lesion sensitivity while outperforming established convolutional baselines across diverse commercial scanner vendors.'
          ]
        },
        {
          label: '32% lower GPU memory',
          priority: 'optional',
          variants: [
            'Hardware benchmarking confirms our sparse engine requires 32% lower GPU memory and delivers sub-second predictions for multi-site deployment.',
            'Simultaneously, benchmarking confirms our sparse inference engine requires 32% lower GPU memory and delivers sub-second triage predictions for multi-site emergency deployment.',
            'Simultaneously, hardware benchmarking confirms that our sparse inference engine requires 32% lower GPU memory and delivers sub-second triage predictions for prospective multi-site deployment.',
            'Simultaneously, hardware benchmarking confirms that our sparse inference engine requires 32% lower GPU memory and delivers sub-second triage predictions, demonstrating readiness for prospective multi-site emergency deployment.'
          ]
        }
      ]
    }
  ];

  const inventory = [
    {
      label: 'Open-source toolkit for 12 rural hospitals',
      variants: [
        'We will deploy an open-source triage toolkit across 12 rural partner hospitals to accelerate adoption.',
        'To accelerate national clinical translation, we will openly release and deploy a turnkey PACS toolkit across 12 rural partner hospitals.',
        'To accelerate national clinical translation, all pretrained weights will ship as an open-source PACS toolkit deployed across 12 rural partner hospitals.',
        'To maximize equitable national clinical translation, all pretrained weights and audit dashboards will be deployed as an open-source PACS toolkit across 12 rural Canadian partner hospitals.'
      ]
    },
    {
      label: 'Mentoring 2 undergraduate researchers',
      variants: [
        'This program directly mentors 2 undergraduate researchers in clinical neuroimaging deployment.',
        'Furthermore, this research program will directly mentor 2 undergraduate researchers in clinical neuroimaging deployment.',
        'Furthermore, this five-year research program will directly recruit and mentor 2 undergraduate researchers in clinical neuroimaging software deployment.',
        'Furthermore, this five-year interdisciplinary training program will directly recruit and mentor 2 undergraduate researchers in hands-on clinical neuroimaging safety auditing and deployment.'
      ]
    }
  ];

  const title = 'Rural Stroke MRI Triage (fictional grant)';
  function grantDelayRules(tiers) {
    const alternatives = [
      'Stroke scans face delays.',
      'Acute stroke MRI reviews are delayed two weeks.',
      'Radiology teams face MRI delays as more patients with acute stroke need specialist review.'
    ];
    return {id:'grant-delay',sourceText:tiers[3],tiers,extraWordings:alternatives,
      authorFacts:[{id:'delay',label:'Acute stroke MRI delays last 14 days.',tiers:[0,1,2,3]}],
      extraFacts:{[alternatives[1]]:['delay']}};
  }
  function create(D) {
    const units = [];

    function addCard(card, sectionId, level) {
      const fluid = card === sections[0].cards[0] ? grantDelayRules(card.variants) : undefined;
      units.push({
        id: `unit-${units.length + 1}`,
        label: card.label,
        sectionId,
        priority: card.priority || 'flexible',
        level,
        ...(fluid ? {fluid} : {}), variants: card.variants
      });
    }

    const article = sections.map((section, index) => {
      const id = `section-${index + 1}`;
      const text = section.cards.map(card => card.variants[3]).join(' ');
      for (const card of section.cards) addCard(card, id, 3);
      return { id, title: section.title, text, target: D.count(text), locked: false, kept: false };
    });
    for (const card of inventory) addCard(card, null, 1);

    return D.setBudget({
      ...D.create(),
      title,
      instructions: 'Fictional grant abstract for exploring manuscript compression. Preserve the stated quantities and comparisons.',
      sections: article,
      units,
      budget: article.reduce((sum, section) => sum + section.target, 0)
    }, 180);
  }

  const api = { create, title };
  root.WordShiftManuscriptDemo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
