(function (root) {
  'use strict';
  const presets = {
    'background-context': {
      tiny: 'Study spaces have different conditions.',
      details: [
        'A building name gives students a destination, but choosing where to work also requires understanding the conditions they are likely to encounter when they arrive.',
        'An otherwise convenient room may offer too few sockets for a long session, while another space may permit conversation that disrupts sustained individual reading.',
        'Students unfamiliar with campus may have limited opportunities to compare these conditions before committing travel time and carrying their materials to a particular location.',
        'Published descriptions can also conceal variation within a building, where a shared entrance leads to rooms with different seating arrangements, rules, and levels of activity.',
        'Accessibility information requires similar care because a general building label does not describe the entire route, the entrance in use, or individual workspace arrangements.',
        'The fictional example therefore treats study spaces as collections of practical conditions that students need to interpret alongside their immediate purpose and personal preferences.',
        'Making those conditions visible could reduce uncertainty during an initial search, although a description alone cannot guarantee that a suitable seat will remain available.',
        'This context frames the map as an aid to choosing and comparing destinations, with the usefulness of each description depending on its clarity and currency.'
      ]
    },
    'background-gap': {
      tiny: 'Can preferences guide campus choices?',
      details: [
        'The question concerns how students explain a choice when relevant conditions are made explicit, including the tradeoffs they accept between a nearby space and another option.',
        'A preference driven search can surface alternatives that a student might overlook when relying only on familiar building names or the distance shown on a map.',
        'However, a visible match between preferences and a description does not establish that the destination will meet those preferences during an actual visit to campus.',
        'The fictional study focuses on the decision process rather than assuming that an attractive interface necessarily improves the quality of a later study session itself.',
        'Confidence is considered alongside the reasons given for each selection, since a confident answer may still depend on information that is incomplete, ambiguous, or outdated.',
        'The research question also leaves room for students to reject a suggested space when the description omits something important to their intended activity or access needs.',
        'Examining these explanations helps distinguish useful support for a decision from a display that merely repeats the preferences a student has already supplied to it.',
        'The resulting account is intended to motivate design questions for further evaluation, while keeping claims about learning, wellbeing, and successful campus navigation outside its scope.'
      ]
    },
    'background-example': {
      tiny: 'A seminar needs suitable conditions.',
      details: [
        'The seminar example makes the decision concrete because the student must consider whether speaking aloud is permitted as well as whether other people are likely to interrupt.',
        'A silent reading area could satisfy a general preference for quiet while still being unsuitable for participation in a discussion that requires using a microphone.',
        'Reliable connectivity is another condition that a building location cannot establish, particularly when the student expects to keep a video connection open throughout the session.',
        'Seating and access to power may become relevant when the seminar follows other classes and the student cannot easily return home to charge a device first.',
        'The student might therefore accept a longer walk in exchange for a description that clearly explains conversation rules, available equipment, and the expected character of the space.',
        'If the description is old, the same choice becomes less secure because room use, maintenance, or changing demand may affect conditions before the student arrives there.',
        'This scenario illustrates why preferences need to be interpreted together, rather than treating quietness, distance, and connectivity as interchangeable indicators of a universally suitable destination.',
        'It also provides a common reference for discussing missing information without assuming that every student shares the same priorities or experiences the campus in the same way.'
      ]
    },
    'methods-design': {
      tiny: 'Students considered three fictional scenarios.',
      details: [
        'The study is presented as a constructed research example for this editing prototype, so its participants, activities, and observations do not represent an independently conducted evaluation.',
        'The fictional map associated each candidate space with descriptions of practical conditions, allowing students to examine the information supporting a possible match to their chosen preferences.',
        'Individual reading provided a scenario in which interruptions and seating could matter, while the group project introduced the need to coordinate discussion with other people.',
        'The online seminar scenario combined the need for connectivity with questions about whether speaking would be acceptable in the selected space during the imagined session.',
        'Together, the scenarios created opportunities to discuss competing needs without treating any single combination of map preferences as the correct answer for every participant involved.',
        'Space descriptions were treated as decision aids rather than reservations, and the fictional tasks did not imply that a listed seat or room was currently available.',
        'Each scenario supplied an intended activity, while leaving participants to describe which environmental conditions they would prioritize when explaining the choice they ultimately made there.',
        'The design emphasized the relationship between stated needs and available information, rather than rewarding participants for selecting a destination preferred in advance by the researchers.',
        'Participants could inspect more than one candidate before settling on a choice, making comparison between descriptions part of the task rather than an exceptional behavior.',
        'A choice was considered interpretable when the accompanying explanation connected the selected space to the scenario, including any uncertainty the participant believed remained after reading.',
        'The fictional design did not include physical visits to selected spaces, so later occupancy, actual connection quality, and experienced comfort were outside the observations described here.',
        'This boundary keeps the example focused on an initial search interaction and makes clear which aspects of real campus use would require a different evaluation.'
      ]
    },
    'methods-procedure': {
      tiny: 'Participants chose spaces and explained.',
      details: [
        'At the start of each scenario, the moderator asked participants to consider the intended activity and identify the conditions they would need from a study space.',
        'Participants then used the preference controls and inspected the resulting descriptions, explaining what information encouraged them to keep considering a space or look for alternatives.',
        'The moderator invited participants to describe uncertainty in their own terms, including conditions they could not infer from the map or information they wanted clarified.',
        'Task completion referred to reaching a stated choice within the fictional search, rather than confirming that the destination was available, accessible, or suitable upon arrival.',
        'Confidence ratings captured participants’ reported certainty about that immediate decision and were interpreted alongside their comments, without treating the ratings as an independent accuracy measure.',
        'Comments about missing information were retained even when participants completed a task, because selecting a destination could coexist with reservations about the quality of its description.',
        'Researchers compared the reasons given across the three scenarios to identify where the same condition supported one activity but created difficulty or uncertainty for another.',
        'The discussion of expected campus use asked how participants might check a description before travelling and what would make them reconsider a choice already made.',
        'Moderation supported explanation of the decision process, but it also meant the example could not establish how students would search independently while managing everyday distractions.',
        'The account kept observed choices, reported confidence, and suggestions for improvement distinct so that a request for a feature was not presented as demonstrated benefit.',
        'No followup visit or later study session formed part of this fictional procedure, and the record therefore contained no direct observation of subsequent learning or comfort.',
        'The procedure supplied qualitative context for interpreting choices while preserving the limited meaning of completion and confidence within the scenario based search activity described here.'
      ]
    },
    'methods-comparison': {
      tiny: 'Participants compared two map formats.',
      details: [
        'The comparison used equivalent search purposes so that participants could explain how each map supported the same kind of decision without introducing an unrelated task.',
        'The conventional map emphasized building locations, providing a familiar way to discuss proximity while leaving practical conditions to be inferred or sought from other sources.',
        'Alternating presentation order addressed one possible source of familiarity, although it could not remove everything participants learned while completing an earlier search in the session.',
        'Researchers treated differences in explanations as prompts for interpretation rather than proof that one interface would produce better destinations during independent campus use.',
        'The fictional comparison did not provide a basis for estimating an effect size or attributing reported confidence solely to the organization of either map.',
        'Participants could mention information they wished both maps supplied, allowing discussion to include shared limitations as well as differences in the search experience.',
        'Matching scenarios helped maintain a common context for comments, while the selected destinations could still differ according to the priorities participants expressed during each search.',
        'A later evaluation would need to examine task equivalence and learning effects more closely before making comparative claims about speed, accuracy, or sustained usefulness.'
      ]
    },
    'results-main': {
      tiny: 'Conditions helped participants explain choices.',
      details: [
        'Within this fictional account, the central observation concerns the explanations attached to selections: students related visible conditions to the activity they were trying to accommodate.',
        'Noise information gave participants a way to discuss whether a place appeared compatible with concentration or conversation, instead of relying entirely on a building’s name.',
        'Seating descriptions similarly provided a concrete basis for discussing practical fit, while leaving open questions about whether a suitable seat would actually be free.',
        'The emphasis on practical fit did not mean distance became irrelevant; it showed how location could be considered alongside conditions rather than determining the choice alone.',
        'Explanations also made tradeoffs visible when a destination seemed promising for one requirement but left another uncertain, such as combining quiet surroundings with permission to speak.',
        'These comments support describing the information as useful for articulating a choice within the scenario, rather than establishing that the selected destinations were objectively better.',
        'Completing a search showed that participants could reach a stated decision using the prototype, but did not verify the conditions they would encounter after travelling.',
        'Reported confidence therefore remains a description of participants’ immediate judgment, with no assumption that confidence was calibrated against independently verified information about each destination.',
        'The fictional observations do not identify a universally preferred space or imply that the same map settings would suit every student completing a similar activity.',
        'Taken together, the explanations illustrate a possible role for contextual descriptions in a search interaction while leaving actual suitability and subsequent study experience unmeasured.'
      ]
    },
    'results-detail': {
      tiny: 'Information freshness remained a concern.',
      details: [
        'Questions about freshness concerned the link between a useful description and conditions at the time of a visit, especially when demand could change during the day.',
        'A description of generally quiet surroundings could still leave students uncertain about temporary events, nearby conversations, or changes in how a room was being used.',
        'Requests for update times indicated that participants wanted context for judging a description, without establishing that timestamps alone would resolve concerns about its accuracy.',
        'The comments distinguish relatively stable features, such as the presence of outlets, from conditions whose usefulness depends more strongly on the moment of a search.',
        'Even stable features may require checking after maintenance or room changes, so an older description cannot automatically be treated as sufficient for every planned activity.',
        'Participants’ concerns also limit how the main observation should be interpreted: being able to explain a choice does not remove uncertainty about the information supporting it.',
        'A visible update record could help communicate when someone last checked a space, while still leaving the student to judge what might have changed subsequently.',
        'The fictional record does not show whether participants would consult such records in everyday use or how much additional detail they would tolerate before searching elsewhere.',
        'These questions point to maintenance and communication as parts of the design problem, alongside the way preferences are entered and candidate spaces are displayed.',
        'The secondary detail therefore qualifies the apparent usefulness of descriptions by making information quality part of the decision, rather than treating every listed condition as assured.'
      ]
    },
    'conclusion-implication': {
      tiny: 'Make practical conditions visible.',
      details: [
        'The design implication is to help students understand why a space might fit an activity and what uncertainty remains before they decide to travel there.',
        'Descriptions should make relevant conditions understandable in context, allowing students to compare the requirements of reading, group discussion, and online participation using their own priorities.',
        'Information freshness belongs in that context because a useful description can become misleading when students cannot judge how recently its underlying conditions were checked.',
        'A visible update time should therefore communicate a limited fact about checking, without implying a reservation or a guarantee that current occupancy has been verified.',
        'Clear distinctions between stable features and changing conditions could help explain what a map can reasonably support during the initial search for a suitable destination.',
        'The example also suggests preserving room for judgment, since a promising match may omit a condition that matters to a particular student or planned activity.',
        'Making the reasons behind a suggestion inspectable would let students evaluate those omissions and compare alternatives before committing to a choice within the map.',
        'Further design work should connect those descriptions to a realistic maintenance process so that the interface does not promise information its operators cannot reliably provide.',
        'These implications remain proposals informed by a fictional scenario, and their value would need to be examined with actual students in realistic campus situations.',
        'The intended contribution is a clearer set of questions about practical fit and trustworthy descriptions, with claims about successful real visits reserved for future evidence.'
      ]
    },
    'conclusion-limit': {
      tiny: 'Real world benefits remain untested.',
      details: [
        'Because the study is fictional, its narrative illustrates how an abstract can describe an evaluation and should not be cited as evidence about student behavior.',
        'Even an actual formative study with the described scope would offer limited grounds for generalizing across campuses with different buildings, services, populations, and access arrangements.',
        'Moderated scenario tasks would also leave uncertainty about independent searches made under time pressure, with changing plans and distractions outside the session setting.',
        'Reported confidence would need careful interpretation because students may feel certain about a destination even when the available description omits an important practical condition.',
        'Physical visits would be needed to examine whether selected spaces match expectations, including the difference between generally described features and conditions encountered on arrival.',
        'Repeated use would raise further questions about whether information stays current and whether students continue consulting the map after becoming more familiar with campus.',
        'Evaluation should include varied access needs and study activities, with opportunities for participants to explain requirements that the original preference controls do not capture.',
        'A comparison with existing resources would need suitable tasks and measures before supporting claims that the preference map improves speed, accuracy, or decision quality.',
        'Longer term learning outcomes would require separate evidence and an appropriate study design; they cannot be inferred from completing searches or reporting confidence during a session.',
        'The example consequently supports exploration of the design questions while retaining clear boundaries around what the imagined procedure, observations, and conclusions can establish.'
      ]
    }
  };
  root.WordShiftPresets = presets;
  if (typeof module !== 'undefined' && module.exports) module.exports = presets;
})(typeof globalThis !== 'undefined' ? globalThis : window);
